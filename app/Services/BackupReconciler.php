<?php

namespace App\Services;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceStatus;
use App\Exceptions\GitRepositoryUnavailable;
use App\Jobs\SendAlert;
use App\Models\BackupRun;
use App\Models\CollectionRun;
use App\Models\Device;
use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

class BackupReconciler
{
    /** Fingerprint of the last pass that examined the history of every enabled device. */
    private const HISTORY_SCAN_KEY = 'netkeep:backup-reconciler:history-scan';

    private const HISTORY_SCAN_TTL_SECONDS = 3600;

    public function __construct(private readonly GitProcessFactory $git) {}

    /**
     * @return array{created:int,failed:int,recovered:int}
     */
    public function reconcile(GitHistory $history, OxidizedClient $oxidized): array
    {
        $created = 0;
        $failed = 0;
        $recovered = 0;
        // Skip per-device history reads while neither the repository nor the device set changed.
        $scan = $this->historyFingerprint();
        $historyCurrent = $scan !== null && Cache::get(self::HISTORY_SCAN_KEY) === $scan;
        $historyComplete = true;
        $nodes = collect($oxidized->nodes())->keyBy(function (mixed $node): string {
            return is_array($node) ? (string) ($node['name'] ?? '') : '';
        });

        Device::query()
            ->where('enabled', true)
            ->with('group:id,name')
            ->chunkById(250, function ($devices) use ($history, $nodes, $historyCurrent, &$historyComplete, &$created, &$failed, &$recovered): void {
                foreach ($devices as $device) {
                    $node = $nodes->get($device->uuid);
                    $nodeStatus = is_array($node)
                        ? strtolower((string) (data_get($node, 'last.status') ?? data_get($node, 'status') ?? ''))
                        : '';
                    $engineEndedAt = $this->engineTime($node, 'end');
                    $engineStartedAt = $this->engineTime($node, 'start');
                    $running = $device->collectionRuns()
                        ->where('status', CollectionRunStatus::Running)
                        ->latest('id')
                        ->first();
                    if ($running?->trigger === CollectionTrigger::Diagnostic) {
                        continue;
                    }
                    $attempt = data_get($node, 'last.netkeep_run_uuid');
                    $belongsToRunning = $running
                        && ($attempt === null || $attempt === $running->uuid)
                        && $engineEndedAt
                        && $running->started_at
                        && $engineEndedAt->greaterThanOrEqualTo($running->started_at)
                        && (! $engineStartedAt || $engineStartedAt->greaterThanOrEqualTo($running->started_at));

                    $failure = CollectionErrorClassifier::forStatus($nodeStatus);
                    if ($belongsToRunning && $failure !== null) {
                        if (app(CollectionRunService::class)->fail($running, $failure)) {
                            $failed++;
                        }

                        continue;
                    }

                    if ($belongsToRunning && in_array($nodeStatus, ['success', 'done', 'unchanged', 'no_change'], true)) {
                        $result = $this->reconcileRun(
                            $running,
                            $history,
                            $engineEndedAt,
                        );
                        $created += $result['created'];
                        $failed += $result['failed'];
                        $recovered += $result['recovered'];

                        continue;
                    }

                    if ($historyCurrent && ! $running) {
                        continue;
                    }

                    try {
                        $latest = $history->versions($device, 1)[0] ?? null;
                    } catch (GitRepositoryUnavailable) {
                        $historyComplete = false;

                        continue;
                    }

                    if (! $latest || BackupRun::query()
                        ->where('device_id', $device->id)
                        ->where('git_commit', $latest['hash'])
                        ->exists()) {
                        continue;
                    }

                    $latestDate = Carbon::parse($latest['date']);
                    if ($running?->started_at && $latestDate->greaterThanOrEqualTo($running->started_at)) {
                        $result = $this->recordCollectionResult($running, $latest, $latestDate);
                        $created += $result['created'];
                        $recovered += $result['recovered'];
                    } elseif ($this->importCommit($device, $latest, $latestDate)) {
                        $created++;
                    }
                }
            });

        if ($scan !== null && $historyComplete && ! $historyCurrent) {
            Cache::put(self::HISTORY_SCAN_KEY, $scan, self::HISTORY_SCAN_TTL_SECONDS);
        }

        CollectionRun::query()
            ->where('status', CollectionRunStatus::Running)
            ->with('device')
            ->where('started_at', '<=', now()->subMinute())
            ->chunkById(100, function ($runs): void {
                foreach ($runs as $run) {
                    if (CollectionDeadline::hasTimedOut($run)) {
                        app(CollectionRunService::class)->fail($run, 'collection_timelimit');
                    }
                }
            });

        return compact('created', 'failed', 'recovered');
    }

    /**
     * @return array{created:int,failed:int,recovered:int}
     */
    public function reconcileRun(
        CollectionRun $running,
        GitHistory $history,
        CarbonInterface $engineEndedAt,
        bool $failWhenMissing = true,
    ): array {
        if ($running->status !== CollectionRunStatus::Running || $running->trigger === CollectionTrigger::Diagnostic
            || ! $running->started_at || $engineEndedAt->isBefore($running->started_at)) {
            return ['created' => 0, 'failed' => 0, 'recovered' => 0];
        }
        if (BackupRun::query()
            ->where('collection_run_id', $running->id)
            ->whereNotNull('git_commit')
            ->exists()) {
            $recovered = app(CollectionRunService::class)->succeed($running, $engineEndedAt);

            return ['created' => 0, 'failed' => 0, 'recovered' => (int) $recovered];
        }

        try {
            $latest = $history->versions($running->device, 1)[0] ?? null;
        } catch (GitRepositoryUnavailable) {
            app(CollectionRunService::class)->fail($running, 'configuration_history_unavailable');

            return ['created' => 0, 'failed' => 1, 'recovered' => 0];
        }
        if (! $latest) {
            if ($failWhenMissing) {
                app(CollectionRunService::class)->fail($running, 'configuration_not_persisted');
            }

            return ['created' => 0, 'failed' => $failWhenMissing ? 1 : 0, 'recovered' => 0];
        }

        return $this->recordCollectionResult($running, $latest, $engineEndedAt);
    }

    /**
     * @param  array{hash:string,date:string,author:string,subject:string}  $latest
     * @return array{created:int,failed:int,recovered:int}
     */
    private function recordCollectionResult(
        CollectionRun $running,
        array $latest,
        CarbonInterface $engineEndedAt,
    ): array {
        return DB::transaction(function () use ($running, $latest, $engineEndedAt): array {
            $device = Device::withTrashed()->lockForUpdate()->findOrFail($running->device_id);
            $locked = $device->collectionRuns()->lockForUpdate()->findOrFail($running->id);
            if ($locked->status !== CollectionRunStatus::Running || $locked->trigger === CollectionTrigger::Diagnostic) {
                return ['created' => 0, 'failed' => 0, 'recovered' => 0];
            }

            $commitBelongsToRun = $locked->started_at !== null
                && Carbon::parse($latest['date'])->greaterThanOrEqualTo($locked->started_at);
            if ($commitBelongsToRun && preg_match('/ from netkeep:([a-f0-9-]{36})$/D', $latest['subject'], $match)
                && $match[1] !== $locked->uuid) {
                return ['created' => 0, 'failed' => 0, 'recovered' => 0];
            }
            $commitWasRecorded = $device->backupRuns()->where('git_commit', $latest['hash'])->exists();
            $changed = $commitBelongsToRun && ! $commitWasRecorded
                && $device->backupRuns()->whereNotNull('git_commit')->exists();

            BackupRun::query()->updateOrCreate(
                ['collection_run_id' => $locked->id],
                [
                    'device_id' => $device->id,
                    'status' => 'completed',
                    'started_at' => $locked->started_at,
                    'finished_at' => $engineEndedAt,
                    'git_commit' => $latest['hash'],
                    'changed' => $changed,
                    'metadata' => array_filter([
                        'subject' => $commitBelongsToRun ? $latest['subject'] : null,
                        'author' => $commitBelongsToRun ? $latest['author'] : null,
                        'engine_status' => 'success',
                        'configuration_changed' => $commitBelongsToRun && ! $commitWasRecorded,
                    ], static fn (mixed $value): bool => $value !== null),
                ],
            );
            $recovered = app(CollectionRunService::class)->succeed($locked, $engineEndedAt);
            if ($changed) {
                $this->notifyChange($device, $latest['hash']);
                app(ConfigurationChanges::class)->classify($device, $latest['hash'], Carbon::parse($latest['date']));
            }

            return ['created' => 1, 'failed' => 0, 'recovered' => (int) $recovered];
        });
    }

    /** @param  array{hash:string,date:string,author:string,subject:string}  $latest */
    private function importCommit(Device $device, array $latest, CarbonInterface $date): bool
    {
        return DB::transaction(function () use ($device, $latest, $date): bool {
            $locked = Device::withTrashed()->lockForUpdate()->findOrFail($device->id);
            if (! $locked->enabled || $locked->trashed() || $locked->backupRuns()->where('git_commit', $latest['hash'])->exists()) {
                return false;
            }

            $hadPrevious = $locked->backupRuns()->whereNotNull('git_commit')->exists();
            $locked->backupRuns()->create([
                'status' => 'completed',
                'started_at' => $date,
                'finished_at' => $date,
                'git_commit' => $latest['hash'],
                'changed' => $hadPrevious,
                'metadata' => ['subject' => $latest['subject'], 'author' => $latest['author']],
            ]);
            // Only a verified run may resolve a failure. Replaying Git history is not a recovery.
            if ($locked->status !== DeviceStatus::Failing
                && (! $locked->last_success_at || $date->isAfter($locked->last_success_at))) {
                $locked->update([
                    'status' => DeviceStatus::Healthy,
                    'last_backup_at' => $date,
                    'last_success_at' => $date,
                    'overdue_alerted_at' => null,
                    'last_error' => null,
                ]);
            }
            if ($hadPrevious) {
                $this->notifyChange($locked, $latest['hash']);
            }

            return true;
        });
    }

    /**
     * The HEAD is read before the pass, so a commit made during the pass forces another full pass.
     */
    private function historyFingerprint(): ?string
    {
        $repository = rtrim((string) config('netkeep.oxidized.git_path'), '/');
        if (! is_dir($repository.'/.git')) {
            return null;
        }

        try {
            $process = $this->git->make($repository, ['rev-parse', '--verify', '--quiet', 'HEAD']);
            $process->setTimeout(15);
            $process->run();
        } catch (\Throwable) {
            return null;
        }
        $head = trim($process->getOutput());
        if (! $process->isSuccessful() || preg_match('/^[a-f0-9]{40,64}$/', $head) !== 1) {
            return null;
        }

        $devices = Device::query()->where('enabled', true)->orderBy('id')->pluck('id')->implode(',');

        return hash('sha256', $head."\n".$devices);
    }

    private function notifyChange(Device $device, string $hash): void
    {
        SendAlert::dispatch('change', 'netkeep.alerts.device_changed', [
            'device_id' => $device->id,
            'device' => $device->name,
            'git_commit' => $hash,
        ])->afterCommit();
    }

    private function engineTime(mixed $node, string $field): ?CarbonInterface
    {
        if (! is_array($node)) {
            return null;
        }

        $ended = data_get($node, 'last.'.$field);
        if (! is_string($ended) || trim($ended) === '') {
            return null;
        }

        try {
            return Carbon::parse($ended);
        } catch (\Throwable) {
            return null;
        }
    }
}
