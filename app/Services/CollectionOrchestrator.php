<?php

namespace App\Services;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Jobs\DispatchCollections;
use App\Jobs\DispatchDeviceCollection;
use App\Jobs\RunDeviceDiagnostic;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\Organization;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CollectionOrchestrator
{
    public function refillAfterCommit(): void
    {
        if (! $this->paused() && CollectionRun::query()
            ->whereIn('status', [CollectionRunStatus::Queued, CollectionRunStatus::Cooldown])
            ->where('scheduled_for', '<=', now())
            ->exists()) {
            DispatchCollections::dispatch(refillOnly: true)->afterCommit();
        }
    }

    private function paused(): bool
    {
        $inbox = rtrim((string) config('netkeep.restore_inbox'), '/');

        return is_file($inbox.'/.maintenance') || is_file($inbox.'/.draining');
    }

    /** @return array{scheduled:int,dispatched:int} */
    public function tick(bool $refillOnly = false): array
    {
        return Cache::lock('netkeep:collection-orchestrator', 55)->get(function () use ($refillOnly): array {
            if (! $refillOnly && ! is_file(rtrim((string) config('netkeep.restore_inbox'), '/').'/.maintenance')) {
                $this->recoverStaleRuns();
            }
            if ($this->paused()) {
                return ['scheduled' => 0, 'dispatched' => 0];
            }
            $scheduled = $refillOnly ? 0 : $this->scheduleDueDevices();
            $dispatched = $this->dispatchQueuedRuns();

            return compact('scheduled', 'dispatched');
        }) ?: ['scheduled' => 0, 'dispatched' => 0];
    }

    private function scheduleDueDevices(): int
    {
        $count = 0;

        Device::query()
            ->where('enabled', true)
            ->where('approval_status', DeviceApprovalStatus::Approved)
            ->whereDoesntHave('collectionRuns', fn ($query) => $query->whereIn('status', [
                CollectionRunStatus::Queued, CollectionRunStatus::Cooldown,
                CollectionRunStatus::Dispatched, CollectionRunStatus::Running,
            ]))
            ->where(fn ($query) => $query
                ->whereNull('next_collection_at')
                ->orWhere('next_collection_at', '<=', now()))
            ->orderBy('id')
            ->chunkById(250, function ($devices) use (&$count): bool {
                foreach ($devices as $device) {
                    if ($this->paused()) {
                        return false;
                    }
                    try {
                        $run = app(CollectionRequestService::class)->request($device, CollectionTrigger::Scheduled);
                        if (! $run->wasRecentlyCreated) {
                            continue;
                        }
                        $count++;
                    } catch (ValidationException) {
                        // Cooldown or a run already in progress: the device is picked up next time.
                        continue;
                    } catch (\Throwable $error) {
                        // Keep scheduling the other devices, but never lose a collection silently.
                        report($error);

                        continue;
                    }
                }

                return true;
            });

        return $count;
    }

    private function dispatchQueuedRuns(): int
    {
        $siteLimit = max(1, min(2, (int) config('netkeep.collections.site_concurrency', 2)));
        /** @var list<int> $dispatched */
        $dispatched = [];

        DB::transaction(function () use ($siteLimit, &$dispatched): void {
            $limit = $this->globalLimit();
            if ($this->paused()) {
                return;
            }

            /** @var array<int, int> $siteCounts */
            $siteCounts = [];
            $activeRuns = CollectionRun::query()
                ->join('devices', 'devices.id', '=', 'collection_runs.device_id')
                ->whereIn('collection_runs.status', [CollectionRunStatus::Dispatched, CollectionRunStatus::Running])
                ->toBase()
                ->get(['devices.site_id']);
            foreach ($activeRuns as $activeRun) {
                $siteId = data_get($activeRun, 'site_id');
                if ($siteId !== null) {
                    $siteCounts[(int) $siteId] = ($siteCounts[(int) $siteId] ?? 0) + 1;
                }
            }

            // Exclude full sites in SQL so their backlog cannot hide eligible devices.
            while ($activeRuns->count() + count($dispatched) < $limit) {
                $fullSites = array_keys(array_filter($siteCounts, fn (int $count): bool => $count >= $siteLimit));
                $run = CollectionRun::query()
                    ->whereIn('status', [CollectionRunStatus::Queued, CollectionRunStatus::Cooldown])
                    ->where('scheduled_for', '<=', now())
                    ->when($fullSites !== [], fn ($query) => $query->whereDoesntHave(
                        'device',
                        fn ($query) => $query->whereIn('site_id', $fullSites),
                    ))
                    ->with('device:id,site_id')
                    ->orderByDesc('priority')
                    ->orderBy('scheduled_for')
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->first();
                if (! $run) {
                    break;
                }

                $run->update([
                    'status' => CollectionRunStatus::Dispatched,
                    'dispatched_at' => now(),
                    'cooldown_until' => null,
                ]);
                app(CollectionRunEventService::class)->record($run, 'dispatched');
                $siteId = $run->device->site_id;
                if ($siteId !== null) {
                    $siteCounts[$siteId] = ($siteCounts[$siteId] ?? 0) + 1;
                }
                $dispatched[] = $run->id;
            }
        });

        foreach ($dispatched as $runId) {
            $run = CollectionRun::query()->find($runId);
            if ($run?->trigger === CollectionTrigger::Diagnostic) {
                RunDeviceDiagnostic::dispatch($runId);
            } else {
                DispatchDeviceCollection::dispatch($runId);
            }
        }

        return count($dispatched);
    }

    private function recoverStaleRuns(): void
    {
        CollectionRun::query()
            ->where('status', CollectionRunStatus::Dispatched)
            ->where('dispatched_at', '<=', now()->subMinutes(2))
            ->update([
                'status' => CollectionRunStatus::Queued,
                'dispatched_at' => null,
                'updated_at' => now(),
            ]);

        CollectionRun::query()
            ->where('status', CollectionRunStatus::Running)
            ->where('started_at', '<=', now()->subMinute())
            ->with('device')
            ->chunkById(100, function ($runs): void {
                foreach ($runs as $run) {
                    if (CollectionDeadline::hasTimedOut($run)) {
                        app(CollectionRunService::class)->fail($run, 'collection_timelimit');
                    }
                }
            });
    }

    private function globalLimit(): int
    {
        $settings = Organization::query()->lockForUpdate()->value('settings') ?? [];
        $configured = (int) ($settings['collection_concurrency'] ?? config('netkeep.collections.concurrency', 5));

        return max(1, min((int) config('netkeep.collections.max_concurrency', 20), $configured));
    }
}
