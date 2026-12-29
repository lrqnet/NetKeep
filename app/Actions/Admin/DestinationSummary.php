<?php

namespace App\Actions\Admin;

use App\Enums\BackupDestinationRunStatus;
use App\Models\BackupDestination;

class DestinationSummary
{
    /** @return array<string, mixed> */
    public static function for(BackupDestination $destination): array
    {
        $archive = $destination->latestArchive;
        $success = $destination->latestSuccessfulArchive;
        $status = $destination->last_run_status->value ?? $archive->status ?? null;
        $ranAt = $destination->last_run_at ?? $archive->completed_at ?? $archive->started_at ?? null;

        return [
            'id' => $destination->id,
            'type' => $destination->type,
            'name' => $destination->name,
            'enabled' => $destination->enabled,
            'minimum_copies' => $destination->minimum_copies,
            'last_success' => $success ? [
                'ran_at' => $success->completed_at,
                'size' => $success->size,
                'checksum' => $success->sha256(),
            ] : null,
            'last_run' => $status === null ? null : [
                'status' => $status,
                'ran_at' => $ranAt,
                'size' => $status === BackupDestinationRunStatus::Completed->value
                    && $archive?->status === BackupDestinationRunStatus::Completed->value
                    ? $archive->size
                    : null,
            ],
        ];
    }
}
