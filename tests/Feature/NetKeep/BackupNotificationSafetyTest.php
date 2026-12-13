<?php

namespace Tests\Feature\NetKeep;

use App\Enums\BackupDestinationRunStatus;
use App\Jobs\RunFullBackup;
use App\Jobs\SendAlert;
use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Services\BackupAlertDispatcher;
use App\Services\FullBackupService;
use Illuminate\Contracts\Bus\Dispatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Log;
use Mockery;
use Tests\TestCase;

class BackupNotificationSafetyTest extends TestCase
{
    use RefreshDatabase;

    public function test_manual_backup_is_not_retried_when_notification_queue_is_unavailable(): void
    {
        $destination = $this->destination('Manual backup');
        $archive = new BackupArchive(['id' => 42, 'path' => 'netkeep/fixture.nkb', 'checksum' => 'fixture']);
        $backups = Mockery::mock(FullBackupService::class);
        $backups->shouldReceive('create')->once()->withArgs(fn (BackupDestination $item): bool => $item->id === $destination->id)
            ->andReturnUsing(function (BackupDestination $item) use ($archive): BackupArchive {
                $item->markRunStatus(BackupDestinationRunStatus::Completed);

                return $archive;
            });
        $this->failingDispatcher(1);

        (new RunFullBackup($destination->id))->handle($backups, app(BackupAlertDispatcher::class));

        $this->assertSame(BackupDestinationRunStatus::Completed, $destination->refresh()->last_run_status);
    }

    public function test_scheduled_backups_continue_after_a_notification_queue_failure(): void
    {
        $first = $this->destination('First destination');
        $second = $this->destination('Second destination');
        $backups = Mockery::mock(FullBackupService::class);
        $backups->shouldReceive('create')->twice()->andReturnUsing(function (BackupDestination $destination): BackupArchive {
            $destination->markRunStatus(BackupDestinationRunStatus::Completed);

            return new BackupArchive(['id' => $destination->id, 'path' => 'netkeep/fixture.nkb', 'checksum' => 'fixture']);
        });
        $this->app->instance(FullBackupService::class, $backups);
        $this->failingDispatcher(2);

        $this->artisan('netkeep:backup')->assertExitCode(1);

        $this->assertSame(BackupDestinationRunStatus::Completed, $first->refresh()->last_run_status);
        $this->assertSame(BackupDestinationRunStatus::Completed, $second->refresh()->last_run_status);
    }

    public function test_queued_backup_does_not_run_after_destination_is_paused(): void
    {
        $destination = $this->destination('Paused after queueing');
        $destination->update(['enabled' => false, 'last_run_status' => 'queued']);
        $backups = Mockery::mock(FullBackupService::class);
        $backups->shouldNotReceive('create');

        (new RunFullBackup($destination->id))->handle($backups, app(BackupAlertDispatcher::class));

        $this->assertNull($destination->refresh()->last_run_status);
    }

    public function test_logging_failure_does_not_retry_a_completed_backup(): void
    {
        $destination = $this->destination('Completed backup');
        $archive = new BackupArchive(['id' => 42, 'path' => 'netkeep/fixture.nkb']);
        $backups = Mockery::mock(FullBackupService::class);
        $backups->shouldReceive('create')->once()->andReturn($archive);
        $this->failingDispatcher(1);
        Log::shouldReceive('warning')->once()->andThrow(new \RuntimeException('fixture_log_failure'));

        (new RunFullBackup($destination->id))->handle($backups, app(BackupAlertDispatcher::class));

        $this->assertNotSame('failed', $destination->refresh()->last_run_status?->value);
    }

    public function test_failed_backup_and_failed_alert_do_not_block_other_destinations(): void
    {
        $first = $this->destination('First destination');
        $second = $this->destination('Second destination');
        $backups = Mockery::mock(FullBackupService::class);
        $calls = 0;
        $backups->shouldReceive('create')->twice()->andReturnUsing(function (BackupDestination $destination) use (&$calls): BackupArchive {
            if (++$calls === 1) {
                throw new \RuntimeException('sensitive-fixture-details');
            }

            return new BackupArchive(['id' => $destination->id, 'path' => 'netkeep/fixture.nkb']);
        });
        $this->app->instance(FullBackupService::class, $backups);
        $dispatcher = Mockery::mock(Dispatcher::class);
        $dispatcher->shouldReceive('dispatch')->twice()->andThrow(new \RuntimeException('fixture_queue_failure'));
        $this->app->instance(Dispatcher::class, $dispatcher);
        Log::spy();

        $this->artisan('netkeep:backup')->assertExitCode(1);

        Log::shouldHaveReceived('warning')->with('full_backup_failed', ['destination_id' => $first->id])->once();
        Log::shouldHaveReceived('warning')->with('backup_alert_enqueue_failed', ['destination_id' => $first->id, 'archive_id' => null])->once();
        Log::shouldHaveReceived('warning')->with('backup_alert_enqueue_failed', ['destination_id' => $second->id, 'archive_id' => $second->id])->once();
        Log::shouldHaveReceived('warning')->times(3);
    }

    private function destination(string $name): BackupDestination
    {
        return BackupDestination::query()->create(['type' => 'local', 'name' => $name, 'enabled' => true, 'config' => []]);
    }

    private function failingDispatcher(int $calls): void
    {
        $dispatcher = Mockery::mock(Dispatcher::class);
        $dispatcher->shouldReceive('dispatch')->times($calls)
            ->withArgs(fn (mixed $job): bool => $job instanceof SendAlert && $job->messageKey === 'netkeep.alerts.backup_completed')
            ->andThrow(new \RuntimeException('fixture_queue_failure'));
        $this->app->instance(Dispatcher::class, $dispatcher);
    }
}
