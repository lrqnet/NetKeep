<?php

namespace App\Services;

use App\Enums\CollectionTrigger;
use App\Models\CollectionRun;
use App\Models\Device;
use Carbon\CarbonInterface;

class CollectionDeadline
{
    public const SCHEDULER_GRACE_SECONDS = 60;

    public static function jitterLimit(Device $device): int
    {
        return max(1, (int) floor($device->backup_interval * 0.1));
    }

    public function dueAt(Device $device): ?CarbonInterface
    {
        $last = $device->last_backup_at;
        $approved = $device->getAttribute('approved_at');
        $first = $approved instanceof CarbonInterface && (! $last || $approved->isAfter($last));
        $anchor = $first ? $approved : ($last ?? $device->created_at);
        if (! $anchor) {
            return null;
        }

        // Scheduling advances next_collection_at even when the queued attempt later fails.
        $latest = $anchor->copy()->addSeconds(($first ? 0 : $device->backup_interval) + self::jitterLimit($device));
        $next = $device->next_collection_at;
        $scheduled = $next && $next->between($anchor, $latest) ? $next : $latest;

        return $scheduled->copy()->addSeconds($device->timeout + self::SCHEDULER_GRACE_SECONDS);
    }

    // Keep the fleet query equivalent to dueAt without loading every device into PHP.
    /** @return literal-string */
    public static function dueTimestampSql(string $driver): string
    {
        $approved = self::epochSql($driver, 'approved_at');
        $last = self::epochSql($driver, 'last_backup_at');
        $created = self::epochSql($driver, 'created_at');
        $next = self::epochSql($driver, 'next_collection_at');
        $first = "($approved is not null and ($last is null or $approved > $last))";
        $anchor = "(case when $first then $approved else coalesce($last, $created) end)";
        $jitter = '(case when devices.backup_interval < 10 then 1 else cast(devices.backup_interval / 10 as integer) end)';
        $latest = "($anchor + (case when $first then 0 else devices.backup_interval end) + $jitter)";

        return "(case when $next between $anchor and $latest then $next else $latest end) + devices.timeout + ".self::SCHEDULER_GRACE_SECONDS;
    }

    /**
     * @param  'approved_at'|'last_backup_at'|'created_at'|'next_collection_at'  $column
     * @return literal-string
     */
    private static function epochSql(string $driver, string $column): string
    {
        return match ($driver) {
            'pgsql' => "extract(epoch from devices.{$column})",
            'sqlite' => "cast(strftime('%s', devices.{$column}) as integer)",
            default => "unix_timestamp(devices.{$column})",
        };
    }

    public static function hasTimedOut(CollectionRun $run): bool
    {
        $seconds = $run->trigger === CollectionTrigger::Diagnostic
            ? 420 : $run->device->timeout + self::SCHEDULER_GRACE_SECONDS;

        return (bool) $run->started_at?->copy()->addSeconds($seconds)->isPast();
    }
}
