<?php

namespace Tests\Feature\NetKeep;

use App\Models\Organization;
use App\Models\UpdateReleaseState;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class CheckUpdatesCommandTest extends TestCase
{
    use RefreshDatabase;

    protected bool $withCompletedSetup = false;

    protected function setUp(): void
    {
        parent::setUp();

        Http::swap(new Factory);
        Http::preventStrayRequests();
    }

    public function test_scheduled_checks_wait_for_setup_before_discovery(): void
    {
        $this->artisan('netkeep:check-updates')->assertSuccessful();

        $this->assertDatabaseCount('update_release_states', 0);
    }

    public function test_a_check_already_in_progress_does_not_fail_the_scheduled_run(): void
    {
        Organization::query()->create([
            'name' => 'Lab', 'slug' => 'lab', 'locale' => 'en', 'timezone' => 'UTC', 'setup_completed_at' => now(),
        ]);
        $lock = Cache::lock('netkeep:update-check', 120);
        $this->assertTrue($lock->get());

        try {
            $this->artisan('netkeep:check-updates --force')
                ->expectsOutputToContain('Another release check is running.')
                ->assertSuccessful();
        } finally {
            $lock->release();
        }

        $this->assertNull(UpdateReleaseState::query()->sole()->last_attempt_at);
    }
}
