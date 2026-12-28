<?php

namespace Tests\Feature\NetKeep;

use App\Models\InventorySource;
use App\Services\InventorySynchronizer;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Mockery;
use Tests\TestCase;

class InventorySyncCommandTest extends TestCase
{
    use RefreshDatabase;

    public function test_scheduled_sync_runs_in_the_background_without_overlap_and_pauses_during_restore(): void
    {
        $inbox = $this->fixtureDirectory();
        config(['netkeep.restore_inbox' => $inbox]);
        $event = collect(app(Schedule::class)->events())
            ->sole(fn (Event $event): bool => str_ends_with((string) $event->command, ' inventory:sync'));

        $this->assertSame('*/5 * * * *', $event->expression);
        $this->assertSame(180, $event->expiresAt);
        $this->assertTrue($event->runInBackground);
        $this->assertTrue($event->onOneServer);
        $this->assertFalse($event->runsInMaintenanceMode());
        // Without an enabled source the scheduler does not start the command.
        $this->assertFalse($event->filtersPass($this->app));
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Disabled', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => false]);
        $this->assertFalse($event->filtersPass($this->app));
        $source->update(['enabled' => true]);
        $this->assertTrue($event->filtersPass($this->app));
        $this->assertFalse($event->shouldSkipDueToOverlapping());
        try {
            $this->assertTrue($event->shouldSkipDueToOverlapping());
        } finally {
            $event->finish($this->app, 0);
        }

        foreach (['.draining', '.maintenance'] as $marker) {
            touch($inbox.'/'.$marker);
            $this->assertFalse($event->filtersPass($this->app));
            unlink($inbox.'/'.$marker);
            $this->assertTrue($event->filtersPass($this->app));
        }
    }

    public function test_command_reports_failure_but_continues_with_other_due_sources(): void
    {
        $failed = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Failed source', 'base_url' => 'https://failed.example.test',
            'token' => 'test-token', 'sync_interval' => 300, 'enabled' => true,
        ]);
        $healthy = InventorySource::query()->create([
            'type' => 'librenms', 'name' => 'Healthy source', 'base_url' => 'https://healthy.example.test',
            'token' => 'test-token', 'sync_interval' => 300, 'enabled' => true,
        ]);
        $synchronizer = Mockery::mock(InventorySynchronizer::class);
        $synchronizer->shouldReceive('sync')->once()->with(Mockery::on(fn ($source) => $source->is($failed)))
            ->andThrow(new \RuntimeException('private upstream detail'));
        $synchronizer->shouldReceive('sync')->once()->with(Mockery::on(fn ($source) => $source->is($healthy)))
            ->andReturn(['created' => 1, 'updated' => 0, 'disabled' => 0]);
        $this->app->instance(InventorySynchronizer::class, $synchronizer);

        $this->artisan('inventory:sync')->assertExitCode(1);

        $this->assertSame('inventory_sync_failed', $failed->refresh()->last_error);
        $this->assertNull($healthy->refresh()->last_error);
    }
}
