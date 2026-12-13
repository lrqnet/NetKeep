<?php

use App\Models\BackupDestination;
use App\Models\NotificationDelivery;
use App\Services\InventorySynchronizer;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Schedule::command('inventory:sync')
    ->everyFiveMinutes()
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
Schedule::command('netkeep:mirror-git')->everyFifteenMinutes()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:check-updates')->everyFiveMinutes()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:auto-update')->everyFiveMinutes()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:reconcile-updates')->everyTenSeconds()->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:prune-backups')->dailyAt('03:30')->withoutOverlapping()->onOneServer();
Schedule::command('netkeep:prune-collection-diagnostics')->hourly()->withoutOverlapping()->onOneServer();
Schedule::call(static fn () => NotificationDelivery::query()
    ->where('updated_at', '<', now()->subDays(90))->delete())
    ->name('netkeep:prune-notification-deliveries')->dailyAt('04:15')->onOneServer();
Schedule::command('queue:prune-batches --hours=72')->daily();

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');
