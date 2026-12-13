<?php

namespace App\Services;

use App\Jobs\SendAlert;
use Illuminate\Support\Facades\Log;

class BackupAlertDispatcher
{
    /** @param array<string, mixed> $context */
    public function dispatch(string $messageKey, array $context): bool
    {
        try {
            SendAlert::dispatch('backup', $messageKey, $context);

            return true;
        } catch (\Throwable) {
            $this->log('backup_alert_enqueue_failed', [
                'destination_id' => is_int($context['destination_id'] ?? null) ? $context['destination_id'] : null,
                'archive_id' => is_int($context['archive_id'] ?? null) ? $context['archive_id'] : null,
            ]);

            return false;
        }
    }

    public function backupFailed(int $destinationId): void
    {
        $this->log('full_backup_failed', ['destination_id' => $destinationId]);
    }

    /** @param array<string, int|null> $context */
    private function log(string $message, array $context): void
    {
        try {
            Log::warning($message, $context);
        } catch (\Throwable) {
            error_log($message);
        }
    }
}
