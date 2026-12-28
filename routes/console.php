<?php

use App\Enums\DangerousFeature;
use App\Models\BackupDestination;
use App\Models\InventorySource;
use App\Models\NotificationDelivery;
use App\Services\DangerousFeatureService;
use App\Services\InventorySynchronizer;
use App\Services\UpdateExchangeService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schedule;

// The scheduler stops through the maintenance marker and SIGTERM, not schedule:pause or schedule:interrupt.
// Skipping those checks avoids reading the database cache every 100 ms during sub-minute events.
Schedule::withoutInterruptionPolling();

// Filters run inside the scheduler process. When a guard cannot decide, run the command as before.
$whenAvailable = static fn (Closure $check): Closure => static function () use ($check): bool {
    try {
        return (bool) $check();
    } catch (Throwable) {
        return true;
    }
};

Schedule::command('inventory:sync')
    ->everyFiveMinutes()
    ->when($whenAvailable(static fn (): bool => InventorySource::query()->where('enabled', true)->exists()))
    ->skip(static fn (): bool => InventorySynchronizer::pausedForRestore())
    ->withoutOverlapping(180)
    ->onOneServer()
    ->runInBackground();
Schedule::command('netkeep:reconcile-backups')->everyMinute()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:dispatch-collections')->everyMinute()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:check-overdue')->everyFiveMinutes()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:backup --queue')
    ->dailyAt('02:30')
    ->when(fn (): bool => BackupDestination::query()
        ->where('enabled', true)
        ->where('is_system', false)
        ->whereIn('type', ['s3', 'local', 'google_drive'])
        ->exists())
    ->withoutOverlapping()
    ->onOneServer();
Schedule::command('netkeep:mirror-git')
    ->everyFifteenMinutes()
    ->when($whenAvailable(static fn (): bool => BackupDestination::query()->where('type', 'git')->where('enabled', true)->exists()))
    ->withoutOverlapping()
    ->onOneServer();
Schedule::command('netkeep:check-updates')->everyFiveMinutes()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:auto-update')
    ->everyFiveMinutes()
    ->when($whenAvailable(static fn (): bool => app(DangerousFeatureService::class)->enabled(DangerousFeature::AutomaticUpdates)))
    ->withoutOverlapping()
    ->onOneServer();
// Start a process only when the updater has written a status file.
Schedule::command('netkeep:reconcile-updates')
    ->everyTenSeconds()
    ->when($whenAvailable(static fn (): bool => File::glob(app(UpdateExchangeService::class)->root().'/status/*.json*') !== []))
    ->withoutOverlapping()
    ->onOneServer();
Schedule::command('netkeep:prune-backups')->dailyAt('03:30')->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:prune-collection-diagnostics')->hourly()->withoutOverlapping()->onOneServer();
Schedule::call(static fn () => NotificationDelivery::query()
    ->where('updated_at', '<', now()->subDays(90))->delete())
    ->name('netkeep:prune-notification-deliveries')->dailyAt('04:15')->onOneServer();
Schedule::command('queue:prune-batches --hours=72')->daily();
Schedule::command('queue:prune-failed --hours=720')->daily();
Schedule::call(static fn () => DB::table((string) config('cache.stores.database.table', 'cache'))
    ->where('expiration', '<', time())->delete())
    ->name('netkeep:prune-expired-cache')
    ->when(static fn (): bool => config('cache.default') === 'database')
    ->dailyAt('04:45')
    ->onOneServer();
