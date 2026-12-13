<?php

namespace App\Services;

use App\Enums\CollectionRunStatus;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Exceptions\InventorySyncBusy;
use App\Models\Device;
use App\Models\InventorySource;
use App\Models\Site;
use App\Models\Tag;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class InventorySynchronizer
{
    public const LOCK_NAME = 'netkeep:inventory-sync';

    private const LOCK_SECONDS = 1800;

    public function __construct(private readonly SafeHttpClient $http) {}

    public static function pausedForRestore(): bool
    {
        $inbox = rtrim((string) config('netkeep.restore_inbox'), '/');

        return is_file($inbox.'/.draining') || is_file($inbox.'/.maintenance');
    }

    private function ensureAvailable(): void
    {
        if (self::pausedForRestore()) {
            throw new InventorySyncBusy(restoring: true);
        }
    }

    /**
     * @param  null|\Closure(array{records:int,fetch_ms:int,apply_ms:int,lock_ms:int}):void  $measure
     * @return array{created:int,updated:int,disabled:int,linked:int,conflicts:int,filtered:int}
     */
    public function sync(InventorySource $source, ?\Closure $measure = null): array
    {
        $lock = Cache::lock(self::LOCK_NAME, self::LOCK_SECONDS);
        $started = hrtime(true);
        if (! $lock->get()) {
            throw new InventorySyncBusy;
        }

        try {
            $this->ensureAvailable();
            $externalDevices = $this->validatedFetch($source);
            $fetched = hrtime(true);
            $deadline = $started + self::LOCK_SECONDS * 1_000_000_000;
            if ($fetched >= $deadline) {
                throw new \RuntimeException('inventory_sync_lock_expired');
            }
            $result = DB::transaction(function () use ($source, $externalDevices, $deadline): array {
                $result = $this->applyFetched($source, $externalDevices);
                if (hrtime(true) >= $deadline) {
                    throw new \RuntimeException('inventory_sync_lock_expired');
                }

                return $result;
            });
        } finally {
            $lock->release();
        }
        $finished = hrtime(true);
        if ($measure) {
            $measure([
                'records' => $result['records'],
                'fetch_ms' => (int) round(($fetched - $started) / 1_000_000),
                'apply_ms' => (int) round(($finished - $fetched) / 1_000_000),
                'lock_ms' => (int) round(($finished - $started) / 1_000_000),
            ]);
        }
        unset($result['records']);

        return $result;
    }

    public function resolveConflict(Device $conflict, Device $primary): void
    {
        $lock = Cache::lock(self::LOCK_NAME, self::LOCK_SECONDS);
        if (! $lock->get()) {
            throw new InventorySyncBusy;
        }

        try {
            $this->ensureAvailable();
            $this->resolveConflictLocked($conflict, $primary);
        } finally {
            $lock->release();
        }
    }

    private function resolveConflictLocked(Device $conflict, Device $primary, bool $automatic = false): void
    {
        $collectionsLock = Cache::lock('netkeep:collection-orchestrator', 55);
        if (! $collectionsLock->get()) {
            throw new \RuntimeException('inventory_collections_busy');
        }
        try {
            $resolve = function () use ($conflict, $primary, $automatic): void {
                $conflict = Device::query()->lockForUpdate()->findOrFail($conflict->id);
                $primary = Device::query()->lockForUpdate()->findOrFail($primary->id);
                if ($conflict->status !== DeviceStatus::Conflict || ! $conflict->inventory_source_id || ! $conflict->external_id
                    || $conflict->is($primary) || $primary->status === DeviceStatus::Conflict
                    || $conflict->inventory_source_id === $primary->inventory_source_id
                    || ! filter_var($conflict->ip_address, FILTER_VALIDATE_IP) || $conflict->ip_address !== $primary->ip_address
                    || $conflict->collectionRuns()->whereIn('status', [CollectionRunStatus::Queued, CollectionRunStatus::Dispatched, CollectionRunStatus::Running, CollectionRunStatus::Cooldown])->exists()
                    || DB::table('inventory_source_links')->where('inventory_source_id', $conflict->inventory_source_id)->where('external_id', $conflict->external_id)->exists()
                    || DB::table('inventory_source_links')->where('inventory_source_id', $conflict->inventory_source_id)->where('device_id', $primary->id)->exists()) {
                    throw new \DomainException('inventory_conflict_not_resolvable');
                }

                if ($automatic && count(Device::query()->where('ip_address', $conflict->ip_address)->lockForUpdate()->pluck('id')->all()) !== 2) {
                    throw new \DomainException('inventory_conflict_not_resolvable');
                }

                $inboundLinks = DB::table('inventory_source_links')->where('device_id', $conflict->id)->lockForUpdate()->get();
                foreach ($inboundLinks as $inbound) {
                    if ($inbound->matched_ip !== $primary->ip_address || $inbound->inventory_source_id === $primary->inventory_source_id
                        || $inbound->inventory_source_id === $conflict->inventory_source_id
                        || DB::table('inventory_source_links')->where('inventory_source_id', $inbound->inventory_source_id)->where('device_id', $primary->id)->exists()) {
                        throw new \DomainException('inventory_conflict_not_resolvable');
                    }
                }
                DB::table('inventory_source_links')->where('device_id', $conflict->id)->update(['device_id' => $primary->id, 'updated_at' => now()]);

                DB::table('inventory_source_links')->insert([
                    'inventory_source_id' => $conflict->inventory_source_id, 'external_id' => $conflict->external_id,
                    'device_id' => $primary->id, 'matched_ip' => $primary->ip_address,
                    'created_at' => now(), 'updated_at' => now(),
                ]);
                DB::table('device_history_links')->where('primary_device_id', $conflict->id)->update(['primary_device_id' => $primary->id, 'updated_at' => now()]);
                DB::table('device_history_links')->insert([
                    'primary_device_id' => $primary->id, 'archived_device_id' => $conflict->id,
                    'inventory_source_id' => $conflict->inventory_source_id, 'external_id' => $conflict->external_id,
                    'created_at' => now(), 'updated_at' => now(),
                ]);
                $conflict->forceFill(['enabled' => false, 'next_collection_at' => null, 'external_id' => null])->save();
                $conflict->delete();
                if ($automatic) {
                    app(AuditLogger::class)->record('integration.conflict_resolved', $primary, [
                        'archived_device_id' => $conflict->id, 'automatic' => true,
                    ]);
                }
            };
            if (DB::transactionLevel() > 0) {
                $resolve();
            } else {
                DB::transaction($resolve);
            }
        } finally {
            $collectionsLock->release();
        }
    }

    /**
     * @param  iterable<int, array<string, mixed>>  $externalDevices
     * @return array{created:int,updated:int,disabled:int,linked:int,conflicts:int,filtered:int,records:int}
     */
    private function applyFetched(InventorySource $source, iterable $externalDevices): array
    {
        $seen = [];
        $created = 0;
        $updated = 0;
        $linked = 0;
        $conflicts = 0;
        $filtered = 0;

        foreach ($externalDevices as $external) {
            $externalId = (string) $external['id'];
            $seen[] = $externalId;

            if (! $this->matchesFilters($source, $external)) {
                $filtered++;

                continue;
            }

            if (($source->settings['link_duplicates'] ?? false) && filter_var($external['ip'], FILTER_VALIDATE_IP)) {
                $existingConflict = Device::query()->where('inventory_source_id', $source->id)
                    ->where('external_id', $externalId)->where('status', DeviceStatus::Conflict->value)
                    ->where('ip_address', $external['ip'])->first();
                if ($existingConflict) {
                    $candidates = Device::query()->where('ip_address', $external['ip'])->whereKeyNot($existingConflict->id)->limit(2)->get();
                    if ($candidates->count() === 1 && $candidates[0]->status !== DeviceStatus::Conflict) {
                        try {
                            $this->resolveConflictLocked($existingConflict, $candidates[0], automatic: true);
                            $linked++;

                            continue;
                        } catch (\DomainException) {
                            // Keep ambiguous or otherwise unsafe conflicts available for manual review.
                        } catch (\RuntimeException $exception) {
                            if ($exception->getMessage() !== 'inventory_collections_busy') {
                                throw $exception;
                            }
                        }
                    }
                }
            }

            (function () use ($source, $external, $externalId, &$created, &$updated, &$linked, &$conflicts): void {
                $linkQuery = DB::table('inventory_source_links')->where('inventory_source_id', $source->id)->where('external_id', $externalId);
                $link = $linkQuery->first();
                if ($link !== null) {
                    $target = Device::query()->find((int) $link->device_id);
                    if ($target && $target->ip_address === $external['ip'] && $link->matched_ip === $external['ip']) {
                        return;
                    }
                    $linkQuery->delete();
                }

                $device = Device::withTrashed()->firstOrNew([
                    'inventory_source_id' => $source->id,
                    'external_id' => $externalId,
                ]);
                $isNew = ! $device->exists;
                if ($isNew && ! $link && ($source->settings['link_duplicates'] ?? false) && filter_var($external['ip'], FILTER_VALIDATE_IP)) {
                    $matches = Device::query()->where('ip_address', $external['ip'])->limit(2)->get();
                    if ($matches->count() === 1 && $matches[0]->status !== DeviceStatus::Conflict && $matches[0]->inventory_source_id !== $source->id
                        && ! DB::table('inventory_source_links')->where('inventory_source_id', $source->id)->where('device_id', $matches[0]->id)->exists()) {
                        DB::table('inventory_source_links')->insert([
                            'inventory_source_id' => $source->id, 'external_id' => $externalId,
                            'device_id' => $matches[0]->id, 'matched_ip' => $external['ip'],
                            'created_at' => now(), 'updated_at' => now(),
                        ]);
                        $linked++;

                        return;
                    }
                }
                $site = empty($external['site'])
                    ? null
                    : Site::query()->firstOrCreate(['name' => (string) $external['site']]);

                $isNew ? $created++ : $updated++;
                // A pending duplicate must not demote the unchanged primary on its next sync.
                $stablePrimary = ! $isNew && ! $device->trashed() && $device->status !== DeviceStatus::Conflict
                    && $device->ip_address === $external['ip'];
                $duplicate = Device::query()
                    ->where('ip_address', (string) $external['ip'])
                    ->when($device->exists, fn ($query) => $query->whereKeyNot($device->id))
                    ->when($stablePrimary, fn ($query) => $query->where('status', '!=', DeviceStatus::Conflict->value))
                    ->first(['id', 'name']);
                $conflict = $duplicate
                    ? "IP já pertence ao equipamento {$duplicate->name} (#{$duplicate->id})."
                    : null;
                if ($conflict !== null) {
                    $conflicts++;
                }
                $device->fill([
                    'name' => (string) $external['name'],
                    'hostname' => $external['hostname'] ?: null,
                    'ip_address' => (string) $external['ip'],
                    'manufacturer' => $external['manufacturer'] ?: null,
                    'hardware_model' => $external['hardware_model'] ?: null,
                    'site_id' => $site?->id,
                    'conflict_reason' => $conflict,
                    'oxidized_model' => $device->oxidized_model ?: 'generic',
                    'external_missing_since' => null,
                ]);
                $sensitiveChanged = $isNew || $device->isDirty(['hostname', 'ip_address']);
                if ($sensitiveChanged || $conflict !== null) {
                    $device->forceFill([
                        'enabled' => false,
                        'status' => $conflict ? DeviceStatus::Conflict : DeviceStatus::Pending,
                        'approval_status' => DeviceApprovalStatus::Pending,
                        'approval_fingerprint' => null,
                        'approved_by' => null,
                        'approved_at' => null,
                        'approved_resolved_addresses' => null,
                        'next_collection_at' => null,
                    ]);
                } elseif (! $external['enabled']) {
                    $device->forceFill(['enabled' => false, 'status' => DeviceStatus::Disabled]);
                } elseif ($device->approval_status === DeviceApprovalStatus::Approved) {
                    $device->forceFill(['enabled' => true]);
                    if ($device->status === DeviceStatus::Disabled) {
                        $device->status = DeviceStatus::Pending;
                    }
                } else {
                    $device->forceFill(['enabled' => false, 'status' => DeviceStatus::Pending]);
                }
                $device->deleted_at = null;
                $device->save();

                $tagIds = collect((array) ($external['tags'] ?? []))
                    ->filter()
                    ->map(fn (mixed $tag): int => Tag::query()->firstOrCreate(['name' => (string) $tag])->id);
                if ($tagIds->isNotEmpty()) {
                    $device->tags()->syncWithoutDetaching($tagIds);
                }
            })();
        }

        $links = DB::table('inventory_source_links')->where('inventory_source_id', $source->id);
        if ($seen !== []) {
            $links->whereNotIn('external_id', $seen);
        }
        $links->delete();

        $missing = Device::query()->where('inventory_source_id', $source->id);
        if ($seen !== []) {
            $missing->whereNotIn('external_id', $seen);
        }
        $missing->whereNull('external_missing_since')->update(['external_missing_since' => now()]);

        $gracePeriod = max(300, (int) ($source->settings['grace_period'] ?? 86400));
        $disabled = Device::query()
            ->where('inventory_source_id', $source->id)
            ->whereNotNull('external_missing_since')
            ->where('external_missing_since', '<=', now()->subSeconds($gracePeriod))
            ->where('enabled', true)
            ->update(['enabled' => false, 'status' => DeviceStatus::Disabled->value]);

        $source->update(['last_synced_at' => now(), 'last_error' => null]);

        return compact('created', 'updated', 'disabled', 'linked', 'conflicts', 'filtered') + ['records' => count($seen)];
    }

    /** @param array<string, mixed> $external */
    private function matchesFilters(InventorySource $source, array $external): bool
    {
        $site = trim((string) ($source->settings['filter_site'] ?? ''));
        $tag = trim((string) ($source->settings['filter_tag'] ?? ''));

        return ($site === '' || mb_strtolower($site) === mb_strtolower(trim((string) ($external['site'] ?? ''))))
            && ($tag === '' || collect((array) ($external['tags'] ?? []))->contains(fn ($value) => mb_strtolower(trim((string) $value)) === mb_strtolower($tag)));
    }

    /** @return resource */
    protected function openStagingFile()
    {
        $staging = tmpfile();
        if ($staging === false) {
            throw new \RuntimeException('inventory_staging_failed');
        }

        return $staging;
    }

    /** @return iterable<int, array<string, mixed>> */
    private function validatedFetch(InventorySource $source): iterable
    {
        $staging = $this->openStagingFile();
        $writtenHash = hash_init('sha256');

        try {
            foreach ($this->fetch($source) as $external) {
                $line = json_encode($external, JSON_THROW_ON_ERROR)."\n";
                hash_update($writtenHash, $line);
                while ($line !== '') {
                    $written = fwrite($staging, $line);
                    if ($written === false || $written === 0) {
                        throw new \RuntimeException('inventory_staging_failed');
                    }
                    $line = substr($line, $written);
                }
            }
            if (! fflush($staging)) {
                throw new \RuntimeException('inventory_staging_failed');
            }
            $expected = hash_final($writtenHash);
        } catch (\Throwable $exception) {
            fclose($staging);
            throw $exception;
        }

        return (function () use ($staging, $expected): iterable {
            try {
                if (! rewind($staging)) {
                    throw new \RuntimeException('inventory_staging_failed');
                }
                $readHash = hash_init('sha256');
                while (($line = fgets($staging)) !== false) {
                    hash_update($readHash, $line);
                    /** @var array<string, mixed> $external */
                    $external = json_decode($line, true, 512, JSON_THROW_ON_ERROR);
                    yield $external;
                }
                // A truncated snapshot can end cleanly between two complete records.
                if (! feof($staging) || ! hash_equals($expected, hash_final($readHash))) {
                    throw new \RuntimeException('inventory_staging_failed');
                }
            } finally {
                fclose($staging);
            }
        })();
    }

    /**
     * @return iterable<int, array<string, mixed>>
     */
    private function fetch(InventorySource $source): iterable
    {
        return match ($source->type) {
            'librenms' => $this->fetchLibreNms($source),
            'netbox' => $this->fetchNetBox($source),
            default => throw new \InvalidArgumentException('Fonte de inventário não suportada.'),
        };
    }

    /**
     * @return iterable<int, array<string, mixed>>
     */
    private function fetchLibreNms(InventorySource $source): iterable
    {
        $offset = 0;
        $seen = [];
        $pages = 0;
        $records = 0;

        do {
            if (++$pages > 1000) {
                throw new \RuntimeException('inventory_page_limit_exceeded');
            }
            $response = $this->client($source)
                ->withHeader('X-Auth-Token', $source->token)
                ->get('/api/v0/devices', ['limit' => 500, 'offset' => $offset]);
            $this->http->assertResponseSize($response);
            $response->throw();
            $devices = $response->json('devices');
            if (! is_array($devices) || ! array_is_list($devices)) {
                throw new \RuntimeException('inventory_invalid_response');
            }
            foreach ($devices as $device) {
                if (! is_array($device) || ! isset($device['device_id'], $device['hostname']) || ! is_scalar($device['device_id']) || ! is_string($device['hostname']) || $device['hostname'] === '') {
                    throw new \RuntimeException('inventory_invalid_record');
                }
                $id = (string) $device['device_id'];
                if (isset($seen[$id])) {
                    throw new \RuntimeException('inventory_invalid_response');
                }
                $seen[$id] = true;
                if (++$records > 50000) {
                    throw new \RuntimeException('inventory_record_limit_exceeded');
                }
                yield [
                    'id' => $id,
                    'name' => ($device['sysName'] ?? null) ?: $device['hostname'],
                    'hostname' => $device['hostname'],
                    'ip' => ($device['ip'] ?? null) ?: $device['hostname'],
                    'site' => $device['location'] ?? null,
                    'manufacturer' => $device['vendor'] ?? null,
                    'hardware_model' => $device['hardware'] ?? null,
                    'enabled' => (int) ($device['disabled'] ?? 0) === 0,
                    'tags' => array_filter([$device['type'] ?? null, $device['os'] ?? null]),
                ];
            }
            $offset += count($devices);
        } while (count($devices) === 500);
    }

    private function netBoxNextUrl(InventorySource $source, string $next): ?string
    {
        $base = parse_url(rtrim($source->base_url, '/'));
        $candidate = parse_url($next);
        if (! is_array($base) || ! is_array($candidate)
            || strtolower((string) ($base['scheme'] ?? '')) !== strtolower((string) ($candidate['scheme'] ?? ''))
            || strtolower((string) ($base['host'] ?? '')) !== strtolower((string) ($candidate['host'] ?? ''))
            || ($base['port'] ?? null) !== ($candidate['port'] ?? null)) {
            throw new \RuntimeException('A paginação do NetBox apontou para uma origem diferente.');
        }

        $path = (string) ($candidate['path'] ?? '');
        $query = isset($candidate['query']) ? '?'.$candidate['query'] : '';

        return $path !== '' ? $path.$query : null;
    }

    /**
     * @return iterable<int, array<string, mixed>>
     */
    private function fetchNetBox(InventorySource $source): iterable
    {
        $url = '/api/dcim/devices/?limit=200';
        $seenPages = [];
        $seenIds = [];
        $expected = null;
        $pages = 0;
        $records = 0;

        while ($url) {
            if (isset($seenPages[$url]) || ++$pages > 1000) {
                throw new \RuntimeException('inventory_pagination_cycle');
            }
            $seenPages[$url] = true;
            $scheme = str_starts_with($source->token, 'nbt_') ? 'Bearer' : 'Token';
            $response = $this->client($source)->withToken($source->token, $scheme)->get($url);
            $this->http->assertResponseSize($response);
            $response->throw();

            $devices = $response->json('results');
            if (! is_array($devices) || ! array_is_list($devices) || ! array_key_exists('next', (array) $response->json())) {
                throw new \RuntimeException('inventory_invalid_response');
            }
            $count = $response->json('count');
            if ($count !== null && (! is_int($count) || $count < 0 || ($expected !== null && $expected !== $count))) {
                throw new \RuntimeException('inventory_invalid_response');
            }
            $expected ??= $count;
            foreach ($devices as $device) {
                if (! is_array($device) || ! isset($device['id']) || ! is_scalar($device['id'])) {
                    throw new \RuntimeException('inventory_invalid_record');
                }
                $id = (string) $device['id'];
                if (isset($seenIds[$id])) {
                    throw new \RuntimeException('inventory_invalid_response');
                }
                $seenIds[$id] = true;
                if (++$records > 50000) {
                    throw new \RuntimeException('inventory_record_limit_exceeded');
                }
                $primary = $device['primary_ip4']['address'] ?? $device['primary_ip']['address'] ?? null;
                yield [
                    'id' => $device['id'],
                    'name' => ($device['name'] ?? null) ?: 'netbox-'.$device['id'],
                    'hostname' => $device['name'] ?? null,
                    'ip' => $primary ? Str::before($primary, '/') : ($device['name'] ?? ''),
                    'site' => $device['site']['name'] ?? null,
                    'manufacturer' => $device['device_type']['manufacturer']['name'] ?? null,
                    'hardware_model' => $device['device_type']['model'] ?? null,
                    'enabled' => ($device['status']['value'] ?? '') === 'active',
                    'tags' => collect((array) ($device['tags'] ?? []))->pluck('name')->all(),
                ];
            }

            $next = $response->json('next');
            if ($next !== null && ! is_string($next)) {
                throw new \RuntimeException('inventory_invalid_response');
            }
            $url = is_string($next) ? $this->netBoxNextUrl($source, $next) : null;
            if ($next !== null && ($url === null || $devices === [])) {
                throw new \RuntimeException('inventory_invalid_response');
            }
        }
        if ($expected !== null && $records !== $expected) {
            throw new \RuntimeException('inventory_invalid_response');
        }
    }

    private function client(InventorySource $source): PendingRequest
    {
        return $this->http->baseUrl($source->base_url)
            ->acceptJson()
            ->retry(2, 500);
    }
}
