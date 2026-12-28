<?php

namespace Tests\Feature\NetKeep;

use App\Models\BackupDestination;
use App\Models\Organization;
use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class SchedulerGuardsTest extends TestCase
{
    use RefreshDatabase;

    public function test_idle_commands_are_not_started_and_start_once_work_exists(): void
    {
        $this->assertFalse((fn (): bool => static::$interruptible || static::$pausable)->bindTo(null, Schedule::class)());

        $exchange = $this->fixtureDirectory();
        config(['netkeep.updates.exchange_path' => $exchange]);
        $updates = $this->event('netkeep:reconcile-updates');
        $this->assertFalse($updates->filtersPass($this->app));
        File::put($exchange.'/status/00000000-0000-4000-8000-000000000000.json', '{}');
        $this->assertTrue($updates->filtersPass($this->app));

        $mirror = $this->event('netkeep:mirror-git');
        $this->assertFalse($mirror->filtersPass($this->app));
        $destination = BackupDestination::query()->create([
            'type' => 'git', 'name' => 'Mirror', 'enabled' => false,
            'config' => ['url' => 'https://git.example.com/netkeep.git', 'auth_type' => 'token', 'token' => 'example-token'],
        ]);
        $this->assertFalse($mirror->filtersPass($this->app));
        $destination->update(['enabled' => true]);
        $this->assertTrue($mirror->filtersPass($this->app));

        $automatic = $this->event('netkeep:auto-update');
        $this->assertFalse($automatic->filtersPass($this->app));
        $organization = Organization::query()->first()
            ?? Organization::query()->create(['name' => 'NetKeep', 'slug' => 'netkeep', 'timezone' => 'UTC']);
        $organization->update(['settings' => ['dangerous_features' => ['automatic_updates' => ['enabled' => true]]]]);
        $this->assertTrue($automatic->filtersPass($this->app));
    }

    private function event(string $command): Event
    {
        return collect(app(Schedule::class)->events())
            ->sole(fn (Event $event): bool => str_ends_with((string) $event->command, ' '.$command));
    }
}
