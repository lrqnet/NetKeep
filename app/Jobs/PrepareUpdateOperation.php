<?php

namespace App\Jobs;

use App\Enums\UpdateOperationStatus;
use App\Models\BackupDestination;
use App\Models\UpdateOperation;
use App\Services\FullBackupService;
use App\Services\UpdateExchangeService;
use App\Services\UpdateSnapshotService;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

class PrepareUpdateOperation implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public int $timeout = 10800;

    public function __construct(public int $operationId)
    {
        $this->onQueue('backups');
    }

    public function handle(
        UpdateSnapshotService $snapshots,
        FullBackupService $backups,
        UpdateExchangeService $exchange,
    ): void {
        $claimed = UpdateOperation::query()
            ->whereKey($this->operationId)
            ->where('status', UpdateOperationStatus::Queued->value)
            ->update([
                'status' => UpdateOperationStatus::BackingUp->value,
                'started_at' => now(),
                'last_progress_at' => now(),
            ]);
        if ($claimed === 0) {
            return;
        }
        $operation = UpdateOperation::query()->findOrFail($this->operationId);
        $snapshots->create($operation);
        if ($operation->backup_destination_id) {
            $destination = BackupDestination::query()
                ->whereKey($operation->backup_destination_id)
                ->where('enabled', true)
                ->whereIn('type', ['local', 's3', 'google_drive'])
                ->where('is_system', false)
                ->firstOrFail();
            $backups->create($destination);
        }
        $ready = UpdateOperation::query()
            ->whereKey($operation->id)
            ->where('status', UpdateOperationStatus::BackingUp->value)
            ->update(['status' => UpdateOperationStatus::Validating->value, 'last_progress_at' => now()]);
        if ($ready === 0) {
            return;
        }
        $exchange->prepare($operation->refresh());
    }

    public function failed(Throwable $exception): void
    {
        UpdateOperation::query()->whereKey($this->operationId)
            ->whereIn('status', [
                UpdateOperationStatus::Queued->value, UpdateOperationStatus::BackingUp->value, UpdateOperationStatus::Validating->value,
            ])->update([
                'status' => UpdateOperationStatus::Failed->value,
                'safe_error_code' => 'update_prepare_failed',
                'completed_at' => now(),
                'last_progress_at' => now(),
            ]);
    }
}
