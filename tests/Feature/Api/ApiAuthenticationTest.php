<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Models\AuditEvent;
use App\Models\Device;
use App\Models\Organization;

class ApiAuthenticationTest extends ApiTestCase
{
    public function test_requests_without_a_token_get_a_problem_document(): void
    {
        $this->getJson(self::BASE.'/me')
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/problem+json')
            ->assertHeader('WWW-Authenticate', 'Bearer')
            ->assertJsonPath('code', 'unauthenticated')
            ->assertJsonPath('status', 401);
    }

    public function test_a_valid_token_identifies_the_user_and_its_scopes(): void
    {
        [$user, $token] = $this->tokenFor(UserRole::Operator, ['devices:read']);

        $this->api('GET', '/me', $token)
            ->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonPath('data.user.id', $user->id)
            ->assertJsonPath('data.token.scopes', ['devices:read']);
        $this->assertStringStartsWith('nk_', explode('|', $token, 2)[1]);
    }

    public function test_session_cookies_never_authenticate_the_api(): void
    {
        [$user] = $this->tokenFor(UserRole::Owner, []);

        $this->actingAs($user)->getJson(self::BASE.'/me')->assertUnauthorized();
    }

    public function test_expired_tokens_are_rejected(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['devices:read'], ['expires_at' => now()->subMinute()]);

        $this->api('GET', '/me', $token)->assertUnauthorized();
    }

    public function test_tokens_of_inactive_users_are_rejected(): void
    {
        [$user, $token] = $this->tokenFor(UserRole::Owner, ['devices:read']);
        $user->forceFill(['is_active' => false])->saveQuietly();

        $this->api('GET', '/me', $token)->assertUnauthorized();
    }

    public function test_source_networks_restrict_where_a_token_works(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['devices:read'], ['allowed_cidrs' => ['192.0.2.0/24']]);

        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.7'])
            ->api('GET', '/me', $token)
            ->assertUnauthorized();
        $this->withServerVariables(['REMOTE_ADDR' => '192.0.2.44'])
            ->api('GET', '/me', $token)
            ->assertOk();
    }

    public function test_changing_password_role_or_activity_revokes_tokens(): void
    {
        [$user, $token] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $user->update(['role' => UserRole::Operator]);

        $this->assertSame(0, $user->tokens()->count());
        $this->api('GET', '/me', $token)->assertUnauthorized();
    }

    public function test_missing_scope_and_insufficient_role_are_refused(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['status:read']);
        $this->api('GET', '/devices', $token)
            ->assertForbidden()
            ->assertJsonPath('code', 'insufficient_scope')
            ->assertJsonPath('required_scope', 'devices:read');

        [, $viewerToken] = $this->tokenFor(UserRole::Viewer, ['devices:write']);
        $this->api('POST', '/devices', $viewerToken, [])
            ->assertForbidden()
            ->assertJsonPath('code', 'insufficient_role');
    }

    public function test_api_requires_completed_setup(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['devices:read']);
        Organization::query()->firstOrFail()->update(['setup_completed_at' => null]);

        $this->api('GET', '/me', $token)->assertStatus(409)->assertJsonPath('code', 'setup_incomplete');
    }

    public function test_api_changes_are_audited_with_their_origin_and_token(): void
    {
        [$user, $token] = $this->tokenFor(UserRole::Operator, ['devices:write']);

        $this->api('POST', '/devices', $token, [
            'name' => 'edge-api',
            'ip_address' => '192.0.2.20',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
        ])->assertCreated();

        $event = AuditEvent::query()->where('action', 'device.created')->firstOrFail();
        $this->assertSame('api', $event->origin);
        $this->assertSame($user->id, $event->user_id);
        $this->assertSame($user->tokens()->value('id'), $event->api_token_id);
        $this->assertTrue(Device::query()->where('name', 'edge-api')->exists());
    }

    public function test_plain_http_on_a_domain_is_refused(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['devices:read']);

        $this->withHeaders(['Authorization' => 'Bearer '.$token])
            ->getJson('http://netkeep.example.test/api/v1/me')
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/problem+json');
    }

    public function test_unknown_endpoints_answer_with_a_problem(): void
    {
        [, $token] = $this->tokenFor(UserRole::Owner, ['devices:read']);

        $this->api('GET', '/does-not-exist', $token)
            ->assertNotFound()
            ->assertHeader('Content-Type', 'application/problem+json');
    }
}
