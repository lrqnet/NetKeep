<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use App\Support\UserInputLimits;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Timebox;
use Inertia\Testing\AssertableInertia;
use Laravel\Fortify\Features;
use Mockery;
use Tests\TestCase;

class AuthenticationTest extends TestCase
{
    use RefreshDatabase;

    public function test_login_screen_can_be_rendered()
    {
        $response = $this->get(route('login'));

        $response
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('auth/login')
                ->where('canRegister', true)
                ->where('inputLimits.email', UserInputLimits::EMAIL)
                ->where('inputLimits.password', UserInputLimits::PASSWORD));
    }

    public function test_login_screen_hides_registration_after_the_first_owner_exists(): void
    {
        User::factory()->create();

        $this->get(route('login'))
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('auth/login')
                ->where('canRegister', false));
    }

    public function test_users_can_authenticate_using_the_login_screen()
    {
        $user = User::factory()->create();

        $response = $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'password',
        ]);

        $this->assertAuthenticated();
        $response->assertRedirect(route('dashboard', absolute: false));
    }

    public function test_users_with_two_factor_enabled_are_redirected_to_two_factor_challenge()
    {
        $this->skipUnlessFortifyHas(Features::twoFactorAuthentication());

        Features::twoFactorAuthentication([
            'confirm' => true,
            'confirmPassword' => true,
        ]);

        $user = User::factory()->withTwoFactor()->create();

        $response = $this->post(route('login'), [
            'email' => $user->email,
            'password' => 'password',
        ]);

        $response->assertRedirect(route('two-factor.login'));
        $response->assertSessionHas('login.id', $user->id);
        $this->assertGuest();
    }

    public function test_users_can_not_authenticate_with_invalid_password()
    {
        $user = User::factory()->create();

        $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'wrong-password',
        ]);

        $this->assertGuest();
    }

    public function test_failed_login_paths_share_the_same_timebox_and_error(): void
    {
        User::factory()->create(['email' => 'active@example.com']);
        User::factory()->create(['email' => 'inactive@example.com', 'is_active' => false]);

        foreach (['missing@example.com', 'active@example.com', 'inactive@example.com'] as $email) {
            $timebox = Mockery::mock(Timebox::class);
            $timebox->shouldReceive('call')->once()
                ->with(Mockery::type('callable'), 200_000)
                ->andReturnUsing(fn (callable $callback) => $callback());
            $this->app->instance(Timebox::class, $timebox);

            $this->post(route('login.store'), [
                'email' => $email,
                'password' => $email === 'inactive@example.com' ? 'password' : 'wrong-password',
            ])->assertSessionHasErrors(['email' => trans('auth.failed')]);

            $this->assertGuest();
        }
    }

    public function test_login_rejects_email_whitespace(): void
    {
        User::factory()->create(['email' => 'owner@example.com']);

        $this->post(route('login.store'), [
            'email' => 'owner name@example.com',
            'password' => 'password',
        ])->assertSessionHasErrors('email');

        $this->assertGuest();
    }

    public function test_login_rejects_credentials_above_their_limits(): void
    {
        $this->post(route('login.store'), [
            'email' => str_repeat('e', UserInputLimits::EMAIL).'@example.com',
            'password' => str_repeat('P', UserInputLimits::PASSWORD + 1),
        ])->assertSessionHasErrors(['email', 'password']);

        $this->assertGuest();
    }

    public function test_users_can_logout()
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->post(route('logout'));

        $response->assertRedirect(route('home'));

        $this->assertGuest();
    }

    public function test_users_are_rate_limited()
    {
        $user = User::factory()->create();

        RateLimiter::increment(md5('login'.implode('|', ['pair', $user->email, '127.0.0.1'])), amount: 5);

        $response = $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'wrong-password',
        ]);

        $response->assertTooManyRequests();
    }

    public function test_one_address_cannot_try_many_accounts()
    {
        RateLimiter::increment(md5('login'.'address|127.0.0.1'), amount: 30);

        $this->post(route('login.store'), [
            'email' => 'another-account@example.com',
            'password' => 'wrong-password',
        ])->assertTooManyRequests();
    }

    public function test_one_account_cannot_be_guessed_from_many_addresses()
    {
        $user = User::factory()->create();
        RateLimiter::increment(md5('login'.'account|'.hash('sha256', $user->email)), amount: 50);

        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.40'])
            ->post(route('login.store'), [
                'email' => $user->email,
                'password' => 'wrong-password',
            ])->assertTooManyRequests();
    }
}
