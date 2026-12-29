<?php

namespace App\Actions\Admin;

use App\Models\UpdateReleaseState;
use App\Services\ReleaseVersion;

class ReleaseSummary
{
    /** @return array<string, mixed> */
    public static function for(UpdateReleaseState $release): array
    {
        $current = ReleaseVersion::normalize((string) config('netkeep.version')) ?? (string) config('netkeep.version');
        $available = filled($release->available_version)
            && ReleaseVersion::compare((string) $release->available_version, $current) > 0;

        return [
            'status' => $available || $release->status !== 'available' ? $release->status : 'up_to_date',
            'current' => $current,
            'candidate' => $available ? $release->available_version : null,
            'compatibility' => $available ? $release->compatibility?->value : null,
            'release_url' => $available ? $release->release_url : null,
            'published_at' => $available ? $release->published_at?->toIso8601String() : null,
            'manual_eligible' => $available && $release->manual_eligible,
            'automatic_eligible' => $available && $release->automatic_eligible,
            'rollback_safe' => $available && $release->rollback_safe,
            'requires_host_steps' => $available && $release->requires_host_steps,
            'estimated_downtime_seconds' => $release->estimated_downtime_seconds,
            'last_attempt_at' => $release->last_attempt_at?->toIso8601String(),
            'last_success_at' => $release->last_success_at?->toIso8601String(),
            'last_error_code' => $release->last_error_code,
        ];
    }
}
