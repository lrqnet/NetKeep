<?php

namespace Tests\Feature\NetKeep;

use App\Jobs\SendAlert;
use App\Models\Device;
use Illuminate\Contracts\Bus\Dispatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Mockery;
use Tests\TestCase;

class OverdueAlertSafetyTest extends TestCase
{
    use RefreshDatabase;

    public function test_first_approval_and_normal_jitter_are_not_overdue_even_if_the_scheduler_has_advanced(): void
    {
        Queue::fake();
        $this->freezeTime();
        $first = Device::query()->create([
            'name' => 'first-schedule', 'ip_address' => '192.0.2.2',
            'oxidized_model' => 'generic', 'enabled' => true,
            'approved_at' => now(), 'next_collection_at' => now()->addMinutes(6),
            'backup_interval' => 3600, 'timeout' => 20,
        ]);
        $repeat = Device::query()->create([
            'name' => 'regular-schedule', 'ip_address' => '192.0.2.3',
            'oxidized_model' => 'generic', 'enabled' => true,
            'last_backup_at' => now()->subHour(), 'next_collection_at' => now()->addMinutes(6),
            'backup_interval' => 3600, 'timeout' => 20,
        ]);
        $this->artisan('netkeep:check-overdue')->assertSuccessful();
        Queue::assertNothingPushed();

        $this->travel(6)->minutes();
        foreach ([$first, $repeat] as $device) {
            $device->update(['next_collection_at' => now()->addHour()]);
        }
        $this->travel(79)->seconds();
        $this->artisan('netkeep:check-overdue')->assertSuccessful();
        Queue::assertNothingPushed();

        $this->travel(2)->seconds();
        $this->artisan('netkeep:check-overdue')->assertSuccessful();
        $this->artisan('netkeep:check-overdue')->assertSuccessful();
        Queue::assertPushed(SendAlert::class, 2);
        $this->assertNotNull($first->refresh()->overdue_alerted_at);
        $this->assertNotNull($repeat->refresh()->overdue_alerted_at);
    }

    public function test_queue_failure_does_not_suppress_future_overdue_alerts(): void
    {
        $device = Device::query()->create([
            'name' => 'overdue-device', 'ip_address' => '192.0.2.1',
            'oxidized_model' => 'generic', 'enabled' => true,
            'last_backup_at' => now()->subHours(2), 'backup_interval' => 3600,
        ]);
        $dispatcher = $this->app->make(Dispatcher::class);
        $failingDispatcher = Mockery::mock(Dispatcher::class);
        $failingDispatcher->shouldReceive('dispatch')->once()->andThrow(new \RuntimeException('queue_unavailable'));
        $this->app->instance(Dispatcher::class, $failingDispatcher);

        $this->artisan('netkeep:check-overdue')->assertExitCode(1);
        $this->assertNull($device->refresh()->overdue_alerted_at);

        $this->app->instance(Dispatcher::class, $dispatcher);
        Queue::fake();
        $this->artisan('netkeep:check-overdue')->assertExitCode(0);
        $this->assertNotNull($device->refresh()->overdue_alerted_at);
        Queue::assertPushed(SendAlert::class, fn (SendAlert $job): bool => $job->event === 'overdue');
    }
}
