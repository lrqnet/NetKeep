<?php

namespace Tests\Feature\NetKeep;

use App\Enums\BackupDestinationRunStatus;
use App\Jobs\PrepareUpdateOperation;
use App\Jobs\RunFullBackup;
use App\Jobs\SendAlert;
use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Models\Organization;
use App\Models\UpdateOperation;
use App\Services\FullBackupService;
use App\Services\UpdateExchangeService;
use App\Services\UpdateSnapshotService;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Tests\TestCase;

class ScheduledBackupSafetyTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        BackupDestination::query()->delete();
    }

    public function test_daily_backup_is_skipped_without_an_enabled_local_or_s3_destination(): void
    {
        $event = $this->backupEvent();

        $this->assertFalse($event->filtersPass($this->app));

        BackupDestination::query()->create([
            'type' => 'git',
            'name' => 'Private mirror',
            'enabled' => true,
            'config' => [],
        ]);
        BackupDestination::query()->create([
            'type' => 'local',
            'name' => 'Paused local vault',
            'enabled' => false,
            'config' => [],
        ]);

        $this->assertFalse($event->filtersPass($this->app));
    }

    public function test_daily_backup_runs_with_an_enabled_local_or_s3_destination(): void
    {
        $event = $this->backupEvent();
        BackupDestination::query()->create([
            'type' => 'local',
            'name' => 'Local vault',
            'enabled' => true,
            'config' => [],
        ]);

        $this->assertTrue($event->filtersPass($this->app));
    }

    public function test_daily_backup_runs_with_an_enabled_google_drive_destination(): void
    {
        $event = $this->backupEvent();
        BackupDestination::query()->create([
            'type' => 'google_drive',
            'name' => 'Drive fixture',
            'enabled' => true,
            'config' => [],
        ]);

        $this->assertTrue($event->filtersPass($this->app));
    }

    public function test_internal_update_destination_does_not_trigger_daily_backups(): void
    {
        BackupDestination::query()->create([
            'type' => 'local', 'name' => 'Internal recovery', 'enabled' => true, 'is_system' => true, 'config' => [],
        ]);

        $this->assertFalse($this->backupEvent()->filtersPass($this->app));
        $this->artisan('netkeep:backup')->assertExitCode(1);
    }

    public function test_scheduled_backups_are_queued_once_per_destination_and_do_not_block_alerts(): void
    {
        Queue::fake();
        foreach (['local', 's3', 'google_drive'] as $type) {
            BackupDestination::query()->create(['name' => $type, 'type' => $type, 'config' => [], 'enabled' => true]);
        }
        $this->assertStringContainsString('--queue', (string) $this->backupEvent()->command);
        $this->artisan('netkeep:backup --queue')->assertSuccessful();
        $this->artisan('netkeep:backup --queue')->assertSuccessful();
        Queue::assertPushed(RunFullBackup::class, 3);
        foreach (BackupDestination::all() as $destination) {
            Queue::assertPushedOn('backups', RunFullBackup::class, fn (RunFullBackup $job): bool => $job->destinationId === $destination->id);
            $this->assertSame(BackupDestinationRunStatus::Queued, $destination->last_run_status);
        }
        $update = new PrepareUpdateOperation(1);
        $this->assertSame('backups', $update->queue);
        $this->assertGreaterThan($update->timeout, config('queue.connections.database.retry_after'));
        $this->assertSame('notifications', (new SendAlert('failure', 'message'))->queue);
    }

    public function test_a_second_database_worker_cannot_reserve_or_fail_an_active_preparation(): void
    {
        config(['queue.default' => 'database']);
        PrepareUpdateOperation::dispatch(42);
        $queue = Queue::connection('database');
        $reserved = $queue->pop('backups');
        $this->assertNotNull($reserved);
        $this->travel(10799)->seconds();
        $this->assertNull($queue->pop('backups'));
        $this->assertDatabaseCount('failed_jobs', 0);
        $this->assertDatabaseHas('jobs', ['queue' => 'backups', 'attempts' => 1]);
        $reserved->delete();
    }

    public function test_duplicate_preparation_and_late_failure_do_not_replace_completed_progress(): void
    {
        $operation = UpdateOperation::query()->create([
            'uuid' => (string) Str::uuid(), 'organization_id' => Organization::query()->firstOrFail()->id,
            'trigger' => 'manual', 'status' => 'queued', 'from_version' => '1.0.0', 'to_version' => '1.0.1',
            'compatibility' => 'same_major', 'requested_at' => now(),
        ]);
        $snapshots = $this->mock(UpdateSnapshotService::class);
        $snapshots->shouldReceive('create')->once()->andReturn(new BackupArchive);
        $exchange = $this->mock(UpdateExchangeService::class);
        $exchange->shouldReceive('prepare')->once();
        $job = new PrepareUpdateOperation($operation->id);
        foreach ([1, 2] as $attempt) {
            $job->handle($snapshots, app(FullBackupService::class), $exchange);
        }
        $this->assertSame('validating', $operation->refresh()->status->value);
        $operation->update(['status' => 'succeeded']);
        $job->failed(new \RuntimeException('stale_worker'));
        $this->assertSame('succeeded', $operation->refresh()->status->value);
    }

    private function backupEvent(): Event
    {
        $event = collect($this->app->make(Schedule::class)->events())
            ->first(fn (Event $candidate): bool => str_contains((string) $candidate->command, 'netkeep:backup'));

        $this->assertInstanceOf(Event::class, $event);

        return $event;
    }
}
