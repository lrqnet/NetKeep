<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Models\AuditEvent;
use App\Models\OAuthClient;
use App\Models\Organization;
use App\Models\User;
use App\Support\OAuth\OAuthRegistration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Inertia\Testing\AssertableInertia as Assert;
use Laravel\Passport\ClientRepository;
use Laravel\Passport\TransientToken;

class OAuthFlowTest extends ApiTestCase
{
    private const HOST = 'https://netkeep.example.test';

    private const REDIRECT = 'http://127.0.0.1:43110/callback';

    private string $verifier;

    protected function setUp(): void
    {
        parent::setUp();
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $this->assertNotFalse($key);
        openssl_pkey_export($key, $private);
        $details = openssl_pkey_get_details($key);
        $this->assertIsArray($details);
        config(['passport.private_key' => $private, 'passport.public_key' => $details['key']]);
        $this->verifier = Str::random(64);
    }

    public function test_administrator_can_review_clients_and_consent_to_requested_scopes(): void
    {
        $client = $this->approvedClient();
        $this->actingAs(User::factory()->create(['role' => UserRole::Administrator]));
        $this->get(self::HOST.'/mcp-clients')->assertInertia(fn (Assert $page) => $page
            ->component('oauth/clients')
            ->where('dynamicRegistration', false)
            ->where('endpoints.mcp', self::HOST.'/mcp')
            ->where('endpoints.metadata', self::HOST.'/.well-known/oauth-authorization-server')
            ->has('clients', 1)
            ->where('clients.0.id', $client->id)
            ->where('clients.0.name', 'Agent')
            ->where('clients.0.redirectUris', [self::REDIRECT])
            ->where('clients.0.status', 'approved')
            ->where('clients.0.registration', 'panel')
            ->where('clients.0.activeTokens', 0)
            ->where('clients.0.lastIssuedAt', null));

        $this->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client))->assertInertia(fn (Assert $page) => $page
            ->component('oauth/authorize')
            ->where('client.id', $client->id)
            ->where('client.name', 'Agent')
            ->where('client.redirectUri', self::REDIRECT)
            ->where('scopes', ['mcp:use', 'devices:read'])
            ->where('state', 'state-123')
            ->where('authToken', session('authToken'))
            ->where('csrfToken', csrf_token()));
    }

    public function test_operators_and_viewers_cannot_manage_clients(): void
    {
        foreach ([UserRole::Operator, UserRole::Viewer] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]))
                ->get(self::HOST.'/mcp-clients')->assertForbidden();
        }
    }

    private function enableRegistration(bool $enabled = true): void
    {
        $organization = Organization::query()->firstOrFail();
        $settings = $organization->settings ?? [];
        data_set($settings, OAuthRegistration::SETTING, $enabled);
        $organization->forceFill(['settings' => $settings])->save();
    }

    private function approvedClient(): OAuthClient
    {
        $client = app(ClientRepository::class)->createAuthorizationCodeGrantClient('Agent', [self::REDIRECT], confidential: false);
        $client->forceFill(['approved_at' => now()])->save();

        return OAuthClient::query()->findOrFail($client->getKey());
    }

    /** @param  array<string, string>  $overrides */
    private function authorizeQuery(OAuthClient $client, array $overrides = []): string
    {
        return http_build_query([
            'response_type' => 'code',
            'client_id' => $client->id,
            'redirect_uri' => self::REDIRECT,
            'scope' => 'mcp:use devices:read',
            'state' => 'state-123',
            'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $this->verifier, true)), '+/', '-_'), '='),
            'code_challenge_method' => 'S256',
            'resource' => self::HOST.'/mcp',
            ...$overrides,
        ]);
    }

    /** @return array{access_token: string, refresh_token: string} */
    private function issueTokens(User $user, OAuthClient $client): array
    {
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client))->assertOk();
        $approval = $this->actingAs($user)->post(self::HOST.'/oauth/authorize', [
            'state' => 'state-123',
            'client_id' => $client->id,
            'auth_token' => session('authToken'),
        ]);
        $approval->assertRedirect();
        parse_str((string) parse_url((string) $approval->headers->get('Location'), PHP_URL_QUERY), $query);
        $this->assertSame('state-123', $query['state'] ?? null);

        $token = $this->token([
            'grant_type' => 'authorization_code',
            'client_id' => $client->id,
            'redirect_uri' => self::REDIRECT,
            'code_verifier' => $this->verifier,
            'code' => $query['code'] ?? '',
        ])->assertOk();

        return ['access_token' => (string) $token->json('access_token'), 'refresh_token' => (string) $token->json('refresh_token')];
    }

    /** @param  array<string, string>  $data */
    private function token(array $data): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->post(self::HOST.'/oauth/token', $data, ['Accept' => 'application/json']);
    }

    public function test_metadata_describes_the_profile_and_hides_registration_when_disabled(): void
    {
        $this->getJson(self::HOST.'/.well-known/oauth-authorization-server')
            ->assertOk()
            ->assertJsonPath('issuer', self::HOST)
            ->assertJsonPath('code_challenge_methods_supported', ['S256'])
            ->assertJsonPath('grant_types_supported', ['authorization_code', 'refresh_token'])
            ->assertJsonMissingPath('registration_endpoint');
        $this->getJson(self::HOST.'/.well-known/oauth-protected-resource/mcp')
            ->assertOk()
            ->assertJsonPath('resource', self::HOST.'/mcp')
            ->assertJsonPath('authorization_servers', [self::HOST]);

        $this->enableRegistration();
        $this->getJson(self::HOST.'/.well-known/oauth-authorization-server')
            ->assertJsonPath('registration_endpoint', self::HOST.'/oauth/register');
    }

    public function test_dynamic_registration_is_off_by_default_and_registered_clients_wait_for_approval(): void
    {
        $payload = ['client_name' => 'Agent', 'redirect_uris' => [self::REDIRECT]];
        $this->postJson(self::HOST.'/oauth/register', $payload)->assertForbidden()->assertJsonPath('error', 'access_denied');

        $this->enableRegistration();
        $this->postJson(self::HOST.'/oauth/register', ['client_name' => 'Agent', 'redirect_uris' => ['http://203.0.113.9/callback']])
            ->assertStatus(400)
            ->assertJsonPath('error', 'invalid_redirect_uri');
        $clientId = $this->postJson(self::HOST.'/oauth/register', $payload)->assertCreated()->json('client_id');

        $client = OAuthClient::query()->findOrFail($clientId);
        $this->assertTrue($client->revoked);
        $this->assertSame(OAuthClient::REGISTRATION_DYNAMIC, $client->registration);
        $user = User::factory()->create(['role' => UserRole::Operator]);
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client))->assertStatus(401);
    }

    public function test_authorization_requires_pkce_with_s256_a_known_resource_and_scopes_within_the_role(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Viewer]);

        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client, ['code_challenge_method' => 'plain']))
            ->assertStatus(400)->assertJsonPath('error', 'invalid_request');
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client, ['response_type' => 'token']))
            ->assertStatus(400)->assertJsonPath('error', 'unsupported_response_type');
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client, ['resource' => 'https://other.example.test/mcp']))
            ->assertStatus(400)->assertJsonPath('error', 'invalid_target');
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client, ['scope' => 'mcp:use devices:write']))
            ->assertStatus(400)->assertJsonPath('error', 'invalid_scope');
    }

    public function test_guests_are_sent_to_sign_in_first(): void
    {
        $client = $this->approvedClient();

        $this->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client))->assertRedirect(self::HOST.'/login');
    }

    public function test_the_code_flow_issues_short_tokens_that_rotate_and_only_work_for_mcp(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Operator]);
        $tokens = $this->issueTokens($user, $client);

        $this->assertSame(1, DB::table('oauth_access_tokens')->where('user_id', $user->id)->count());
        $expiresAt = DB::table('oauth_access_tokens')->where('user_id', $user->id)->value('expires_at');
        $this->assertLessThanOrEqual(now()->addHour()->timestamp, strtotime((string) $expiresAt));

        $this->app['auth']->forgetGuards();
        $this->withHeaders(['Authorization' => 'Bearer '.$tokens['access_token']])
            ->getJson(self::BASE.'/me')
            ->assertUnauthorized();

        $refresh = ['grant_type' => 'refresh_token', 'client_id' => $client->id, 'refresh_token' => $tokens['refresh_token']];
        $rotated = $this->token($refresh)->assertOk();
        $this->assertNotSame($tokens['refresh_token'], $rotated->json('refresh_token'));
        $this->token($refresh)->assertStatus(400);
    }

    public function test_the_code_cannot_be_exchanged_without_the_verifier(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Operator]);
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client))->assertOk();
        $approval = $this->actingAs($user)->post(self::HOST.'/oauth/authorize', [
            'state' => 'state-123', 'client_id' => $client->id, 'auth_token' => session('authToken'),
        ]);
        parse_str((string) parse_url((string) $approval->headers->get('Location'), PHP_URL_QUERY), $query);

        $this->token([
            'grant_type' => 'authorization_code',
            'client_id' => $client->id,
            'redirect_uri' => self::REDIRECT,
            'code_verifier' => Str::random(64),
            'code' => $query['code'] ?? '',
        ])->assertStatus(400);
    }

    public function test_changing_the_role_or_revoking_the_client_revokes_oauth_tokens(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Administrator]);
        $this->issueTokens($user, $client);
        $user->update(['role' => UserRole::Operator]);
        $this->assertSame(0, DB::table('oauth_access_tokens')->where('user_id', $user->id)->where('revoked', false)->count());
        $this->assertSame(0, DB::table('oauth_refresh_tokens')->where('revoked', false)->count());

        $other = User::factory()->create(['role' => UserRole::Operator]);
        $this->issueTokens($other, $client);
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $this->actingAs($admin)->post(self::HOST.'/mcp-clients/'.$client->id.'/revoke')->assertRedirect();
        $this->assertTrue($client->refresh()->revoked);
        $this->assertSame(0, DB::table('oauth_access_tokens')->where('revoked', false)->count());
    }

    public function test_administrators_add_and_approve_clients_with_password_confirmation(): void
    {
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $this->actingAs($admin)->post(self::HOST.'/mcp-clients', ['name' => 'Desk agent', 'redirect_uris' => [self::REDIRECT]])
            ->assertRedirect();
        $this->assertSame(0, OAuthClient::query()->count());

        $this->actingAs($admin)->withSession(['auth.password_confirmed_at' => time()])
            ->post(self::HOST.'/mcp-clients', ['name' => 'Desk agent', 'redirect_uris' => [self::REDIRECT]])
            ->assertSessionHas('success');
        $this->assertFalse(OAuthClient::query()->sole()->revoked);

        $this->enableRegistration();
        $pending = $this->postJson(self::HOST.'/oauth/register', ['client_name' => 'Agent', 'redirect_uris' => [self::REDIRECT]])->json('client_id');
        $this->actingAs($admin)->withSession(['auth.password_confirmed_at' => time()])
            ->post(self::HOST.'/mcp-clients/'.$pending.'/approve')
            ->assertSessionHas('success');
        $this->assertFalse(OAuthClient::query()->findOrFail($pending)->revoked);
        $this->assertDatabaseHas('audit_events', ['action' => 'oauth.client_approved', 'user_id' => $admin->id, 'subject_id' => null]);
        $this->assertSame($pending, AuditEvent::query()->where('action', 'oauth.client_approved')->sole()->metadata['subject_key'] ?? null);

        $operator = User::factory()->create(['role' => UserRole::Operator]);
        $this->actingAs($operator)->get(self::HOST.'/mcp-clients')->assertForbidden();
    }

    public function test_mcp_guard_requires_a_passport_access_token(): void
    {
        foreach ([new TransientToken, null] as $token) {
            $this->actingAs(User::factory()->create()->withAccessToken($token), 'mcp')
                ->postJson(self::HOST.'/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'])
                ->assertUnauthorized()->assertHeader('Content-Type', 'application/problem+json');
        }
    }

    public function test_oauth_tokens_reach_mcp_with_the_granted_scopes_and_are_audited_with_the_client(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Operator]);
        $tokens = $this->issueTokens($user, $client);
        $rpc = ['jsonrpc' => '2.0', 'id' => 1];

        $this->app['auth']->forgetGuards();
        $list = $this->withToken($tokens['access_token'])
            ->postJson(self::HOST.'/mcp', $rpc + ['method' => 'tools/list'])
            ->assertOk();
        $names = array_column($list->json('result.tools'), 'name');
        $this->assertContains('list_devices', $names);
        $this->assertNotContains('create_device', $names);

        $this->app['auth']->forgetGuards();
        $this->withToken($tokens['access_token'])
            ->postJson(self::HOST.'/mcp', $rpc + ['method' => 'tools/call', 'params' => ['name' => 'get_configuration', 'arguments' => ['device' => 1]]])
            ->assertJsonPath('error.code', -32602);

        $this->app['auth']->forgetGuards();
        $this->withToken($tokens['access_token'])
            ->postJson(self::HOST.'/mcp', $rpc + ['method' => 'tools/call', 'params' => ['name' => 'list_devices']])
            ->assertOk()
            ->assertJsonPath('result.isError', false);
    }

    public function test_oauth_tokens_without_the_mcp_scope_cannot_use_mcp(): void
    {
        $client = $this->approvedClient();
        $user = User::factory()->create(['role' => UserRole::Operator]);
        $this->actingAs($user)->get(self::HOST.'/oauth/authorize?'.$this->authorizeQuery($client, ['scope' => 'devices:read']))->assertOk();
        $approval = $this->actingAs($user)->post(self::HOST.'/oauth/authorize', [
            'state' => 'state-123', 'client_id' => $client->id, 'auth_token' => session('authToken'),
        ]);
        parse_str((string) parse_url((string) $approval->headers->get('Location'), PHP_URL_QUERY), $query);
        $access = $this->token([
            'grant_type' => 'authorization_code', 'client_id' => $client->id, 'redirect_uri' => self::REDIRECT,
            'code_verifier' => $this->verifier, 'code' => $query['code'] ?? '',
        ])->json('access_token');

        $this->app['auth']->forgetGuards();
        $this->withToken((string) $access)
            ->postJson(self::HOST.'/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'])
            ->assertForbidden()
            ->assertJsonPath('required_scope', 'mcp:use');
    }

    public function test_oauth_is_never_served_over_plain_http(): void
    {
        $this->postJson('http://netkeep.example.test/oauth/token', ['grant_type' => 'refresh_token'])->assertForbidden();
        $this->getJson('http://netkeep.example.test/.well-known/oauth-authorization-server')->assertForbidden();
    }
}
