<?php

namespace App\Jobs;

use App\Enums\BackupDestinationRunStatus;
use App\Models\BackupDestination;
use App\Services\BackupAlertDispatcher;
use App\Services\FullBackupService;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;
use Throwable;

class RunFullBackup implements ShouldBeUnique, ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public int $timeout = 7200;

    public int $uniqueFor = 25200;

    /** @var list<int> */
    public array $backoff = [300, 900, 1800];

    public function __construct(public int $destinationId)
    {
        $this->onQueue('backups');
    }

    public static function enqueue(BackupDestination $destination): void
    {
        DB::transaction(function () use ($destination): void {
            $locked = BackupDestination::query()->lockForUpdate()->findOrFail($destination->id);
            if (! $locked->enabled || $locked->is_system || ! in_array($locked->type, ['local', 's3', 'google_drive'], true)) {
                return;
            }
            $job = new self($locked->id);
            if (in_array($locked->last_run_status, [BackupDestinationRunStatus::Queued, BackupDestinationRunStatus::Running], true)
                && $locked->last_run_at?->isAfter(now()->subSeconds($job->uniqueFor))) {
                return;
            }

            $locked->markRunStatus(BackupDestinationRunStatus::Queued);
            dispatch($job);
        });
    }

    public function uniqueId(): string
    {
        return (string) $this->destinationId;
    }

    public function handle(FullBackupService $backups, BackupAlertDispatcher $alerts): void
    {
        $destination = BackupDestination::query()->find($this->destinationId);
        if (! $destination || ! $destination->enabled || $destination->is_system
            || ! in_array($destination->type, ['local', 's3', 'google_drive'], true)) {
            if ($destination && ! $destination->enabled) {
                BackupDestination::query()->whereKey($destination->id)->where('enabled', false)
                    ->where('last_run_status', BackupDestinationRunStatus::Queued->value)
                    ->update(['last_run_status' => null]);
            }

            return;
        }
        $archive = $backups->create($destination);
        $alerts->dispatch(
            'netkeep.alerts.backup_completed',
            ['archive_id' => $archive->id, 'destination_id' => $destination->id, 'checksum' => $archive->checksum, 'destination' => $destination->name],
        );
    }

    public function failed(Throwable $exception): void
    {
        BackupDestination::query()
            ->find($this->destinationId)
            ?->markRunStatus(BackupDestinationRunStatus::Failed);
        app(BackupAlertDispatcher::class)->dispatch(
            'netkeep.alerts.backup_failed',
            ['destination_id' => $this->destinationId, 'status' => 'failed'],
        );
    }
}
