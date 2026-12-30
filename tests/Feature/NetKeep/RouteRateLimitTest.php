<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class RouteRateLimitTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Route::middleware(['web', 'throttle:30,1'])->post('/rate-limit-test/frequent', fn () => 'ok')->name('rate-limit-test.frequent');
        Route::middleware(['web', 'throttle:3,10'])->post('/rate-limit-test/rare', fn () => 'ok')->name('rate-limit-test.rare');
        Route::middleware(['web', 'throttle:3,10'])->post('/rate-limit-test/unnamed', fn () => 'ok');
    }

    public function test_each_route_keeps_its_own_counter_for_the_same_user(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);

        for ($attempt = 0; $attempt < 5; $attempt++) {
            $this->actingAs($owner)->post('/rate-limit-test/frequent')->assertOk();
        }

        for ($attempt = 0; $attempt < 3; $attempt++) {
            $this->actingAs($owner)->post('/rate-limit-test/rare')->assertOk();
            $this->actingAs($owner)->post('/rate-limit-test/unnamed')->assertOk();
        }

        $this->actingAs($owner)->post('/rate-limit-test/frequent')->assertOk();
    }

    public function test_the_panel_explains_a_rate_limit_instead_of_an_error_page(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);

        for ($attempt = 0; $attempt < 3; $attempt++) {
            $this->actingAs($owner)->post('/rate-limit-test/rare')->assertOk();
        }

        $this->actingAs($owner)->post('/rate-limit-test/rare')->assertTooManyRequests();
        $this->actingAs($owner)
            ->from('/data-protection')
            ->withHeader('X-Inertia', 'true')
            ->post('/rate-limit-test/rare')
            ->assertRedirect('/data-protection')
            ->assertSessionHas('error', fn (string $message): bool => str_starts_with($message, 'Too many attempts. Try again in '));
    }

    public function test_json_clients_still_receive_too_many_requests(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);

        for ($attempt = 0; $attempt < 3; $attempt++) {
            $this->actingAs($owner)->postJson('/rate-limit-test/rare')->assertOk();
        }

        $this->actingAs($owner)->postJson('/rate-limit-test/rare')->assertTooManyRequests()->assertHeader('Retry-After');
    }
}
