<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\Site;
use App\Models\User;
use App\Services\MailDelivery;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Tests\TestCase;

class UserManagementRegressionTest extends TestCase
{
    use RefreshDatabase;

    public function test_invitation_requires_a_real_mail_transport_before_creating_a_user(): void
    {
        config(['mail.default' => 'log']);
        Notification::fake();
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->post('/users', ['name' => 'Example', 'email' => 'fake@example.test', 'role' => 'viewer', 'locale' => 'en'])
            ->assertSessionHasErrors('email');
        $this->assertDatabaseMissing('users', ['email' => 'fake@example.test']);
        Notification::assertNothingSent();
    }

    public function test_password_reset_does_not_send_tokens_to_a_log_transport(): void
    {
        config(['mail.default' => 'log']);
        Notification::fake();
        $user = User::factory()->create();
        $this->assertSame(Password::RESET_LINK_SENT, Password::sendResetLink(['email' => $user->email]));
        Notification::assertNothingSent();
        $this->get(route('password.request'))->assertInertia(fn ($page) => $page->where('mailAvailable', false));
    }

    public function test_invitation_delivery_failure_is_reported_without_exposing_the_error(): void
    {
        config(['mail.default' => 'smtp']);
        Password::shouldReceive('sendResetLink')->once()->andThrow(new \RuntimeException('secret transport details'));
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $response = $this->actingAs($owner)->post('/users', ['name' => 'Example', 'email' => 'fake@example.test', 'role' => 'viewer', 'locale' => 'en']);
        $response->assertRedirect()->assertSessionHas('warning', __('netkeep.users.invite_manual'));
        $this->assertDatabaseHas('users', ['email' => 'fake@example.test']);
        $this->assertStringNotContainsString('secret transport details', $response->getContent());
    }

    public function test_fallback_mailers_cannot_hide_a_log_transport(): void
    {
        config(['mail.default' => 'failover', 'mail.mailers.failover.mailers' => ['smtp', 'log']]);
        $this->assertFalse(app(MailDelivery::class)->available());
        config(['mail.mailers.failover.mailers' => ['smtp']]);
        $this->assertTrue(app(MailDelivery::class)->available());
        config(['mail.mailers.failover.mailers' => ['failover']]);
        $this->assertFalse(app(MailDelivery::class)->available());
    }

    public function test_users_can_be_searched_and_paginated(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        User::factory()->count(26)->create();
        User::factory()->create(['name' => 'Distinctive Operator']);
        $this->actingAs($owner)->get('/users')->assertInertia(fn ($page) => $page->has('users.data', 25)->where('users.last_page', 2));
        $this->actingAs($owner)->get('/users?search=distinctive')->assertInertia(fn ($page) => $page->has('users.data', 1)->where('users.data.0.name', 'Distinctive Operator'));
    }

    public function test_catalogs_can_be_searched_and_paginated(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        for ($index = 0; $index < 26; $index++) {
            Site::query()->create(['name' => 'Site '.str_pad((string) $index, 2, '0', STR_PAD_LEFT)]);
        }
        $this->actingAs($owner)->get('/catalog')->assertInertia(fn ($page) => $page->has('sites.data', 25)->where('sites.last_page', 2));
        $this->actingAs($owner)->get('/catalog?search=site%2025')->assertInertia(fn ($page) => $page->has('sites.data', 1)->where('sites.data.0.name', 'Site 25'));
    }

    public function test_owner_can_update_profile_without_transferring_ownership(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])
            ->put("/users/{$owner->id}", [
                'name' => 'Updated Owner', 'email' => $owner->email,
                'role' => 'owner', 'locale' => 'en', 'is_active' => true,
            ])->assertRedirect()->assertSessionHasNoErrors();
        $this->assertSame('Updated Owner', $owner->refresh()->name);
        $this->assertSame(UserRole::Owner, $owner->role);
    }

    public function test_owner_cannot_promote_another_user_through_profile_update(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $viewer = User::factory()->create(['role' => UserRole::Viewer]);
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])
            ->put("/users/{$viewer->id}", [
                'name' => $viewer->name, 'email' => $viewer->email,
                'role' => 'owner', 'locale' => 'en', 'is_active' => true,
            ])->assertUnprocessable();
        $this->assertSame(UserRole::Viewer, $viewer->refresh()->role);
    }
}
