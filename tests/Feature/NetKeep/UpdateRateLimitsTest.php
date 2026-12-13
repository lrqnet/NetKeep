<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

class UpdateRateLimitsTest extends TestCase
{
    use RefreshDatabase;

    public function test_update_and_reauthentication_requests_have_separate_ten_minute_limits(): void
    {
        Queue::fake();
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->freezeTime();
        $limits = ['/updates/reauthenticate' => 6, '/updates/run' => 3];

        foreach ($limits as $route => $limit) {
            for ($attempt = 0; $attempt < $limit; $attempt++) {
                $this->postJson($route)->assertUnprocessable();
            }
            $this->postJson($route)->assertTooManyRequests()->assertHeader('Retry-After', '600');
        }

        $this->travel(599)->seconds();
        foreach ($limits as $route => $limit) {
            $this->postJson($route)->assertTooManyRequests()->assertHeader('Retry-After', '1');
        }

        $this->travel(2)->seconds();
        foreach ($limits as $route => $limit) {
            $this->postJson($route)->assertUnprocessable();
        }
        $this->assertDatabaseCount('update_operations', 0);
        Queue::assertNothingPushed();
    }
}
