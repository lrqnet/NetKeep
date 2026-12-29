<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\AuditEvent;
use App\Models\Organization;
use App\Models\User;
use App\Services\OxidizedEngineConfigService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ApiIpAccessTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string,string,string,string}> */
    public static function addresses(): array
    {
        return [
            'IPv4' => ['192.0.2.10', '198.51.100.20', '198.51.100.0/24', '203.0.113.1'],
            'IPv6' => ['[2001:db8::10]', '2001:db8:1::20', '2001:db8:1::/64', '2001:db8:2::1'],
        ];
    }

    #[DataProvider('addresses')]
    public function test_access_policy(string $host, string $client, string $network, string $outside): void
    {
        $ip = trim($host, '[]');
        Organization::query()->firstOrFail()->update(['canonical_url' => 'https://example.test', 'api_addresses' => [$ip]]);
        Route::get('/api/v1/ping', fn () => 'pong')->middleware('web');
        Route::get('/mcp', fn () => 'pong');
        $this->get('http://127.0.0.1/internal/caddy/ask?domain='.$ip)->assertOk();
        $this->get('http://127.0.0.1/internal/caddy/ask?domain='.$outside)->assertForbidden();
        foreach (['/', '/login', '/up', '/missing', '/mcp-other'] as $path) {
            $this->get("https://{$host}{$path}")->assertNotFound()->assertHeader('Content-Type', 'application/problem+json');
        }
        $this->get("https://{$host}/api/v1/missing")->assertNotFound()->assertHeader('Content-Type', 'application/problem+json');
        $this->get('https://example.test/api/v1/ping')->assertOk()->assertHeader('Strict-Transport-Security');
        $this->get('http://example.test/api/v1/ping')->assertForbidden();
        $this->withServerVariables(['REMOTE_ADDR' => $client]);
        foreach (['api/v1/ping', 'mcp'] as $path) {
            $this->get("https://{$host}/{$path}")->assertOk()->assertHeaderMissing('Strict-Transport-Security');
            $this->get("http://{$host}/{$path}")->assertForbidden()->assertHeader('Content-Type', 'application/problem+json');
        }
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))->withSession(['auth.password_confirmed_at' => time()]);
        $url = 'https://example.test/system/dangerous-features/http_ip_api';
        $data = ['enabled' => true, 'confirmation' => 'ENABLE http_ip_api'];
        $this->patchJson($url, $data)->assertUnprocessable();
        $this->patchJson($url, $data + ['source_cidrs' => [$ip.'/129']])->assertUnprocessable();
        $this->patchJson($url, $data + ['source_cidrs' => array_fill(0, 17, $network)])->assertUnprocessable();
        $this->patchJson($url, $data + ['source_cidrs' => [$network]])->assertRedirect();
        foreach (['api/v1/ping', 'mcp'] as $path) {
            $this->get("http://{$host}/{$path}")->assertOk()->assertSee('pong');
        }
        $personal = User::factory()->create()->createToken('test', ['devices:read'], now()->addDay())->plainTextToken;
        $this->get("http://{$host}/mcp", ['Authorization' => 'Bearer '.$personal])->assertOk();
        foreach (['oauth.jwt.signature', $personal.'invalid'] as $bearer) {
            $this->get("http://{$host}/mcp", ['Authorization' => 'Bearer '.$bearer])->assertForbidden()->assertHeader('Content-Type', 'application/problem+json');
        }
        foreach (['oauth/token', '.well-known/oauth-authorization-server', '.well-known/oauth-protected-resource/mcp'] as $path) {
            $this->get("http://{$host}/{$path}")->assertForbidden()->assertHeader('Content-Type', 'application/problem+json');
        }
        $this->withServerVariables(['REMOTE_ADDR' => $outside])->get("http://{$host}/mcp", ['X-Forwarded-For' => $client])->assertForbidden();
        $this->assertDatabaseHas('audit_events', ['action' => 'security.http_ip_api.used', 'ip_address' => $client]);
        $this->assertSame(1, AuditEvent::query()->where('action', 'security.http_ip_api.used')->count());
        $this->travel(61)->minutes();
        $this->withServerVariables(['REMOTE_ADDR' => $client])->get("http://{$host}/mcp")->assertOk();
        $this->assertSame(2, AuditEvent::query()->where('action', 'security.http_ip_api.used')->count());
    }

    public function test_settings_and_root_certificate_are_limited_to_system_managers(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.caddy_data_path' => $root]);
        $this->actingAs(User::factory()->create(['role' => UserRole::Operator]));
        $this->get('/system/root-ca')->assertForbidden();
        $this->putJson('/system')->assertForbidden();
        $this->actingAs(User::factory()->create(['role' => UserRole::Administrator]));
        $this->get('/system/root-ca')->assertNotFound();
        File::ensureDirectoryExists($root.'/pki/authorities/local');
        File::put($root.'/pki/authorities/local/root.crt', 'fixture');
        $this->get('/system/root-ca')->assertDownload('netkeep-root-ca.crt');
        $this->putJson('/system')->assertStatus(423);
        $this->withSession(['auth.password_confirmed_at' => time()]);
        $this->putJson('/system', ['api_addresses' => ['example.test']])->assertJsonValidationErrors('api_addresses.0');
        $this->putJson('/system', ['api_addresses' => array_fill(0, 9, '192.0.2.10')])->assertJsonValidationErrors('api_addresses');
        $this->mock(OxidizedEngineConfigService::class)->shouldReceive('configure')->twice();
        foreach ([UserRole::Administrator, UserRole::Owner] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]));
            $this->get('/system/root-ca')->assertDownload();
            $this->put('/system', [
                'name' => 'Example', 'locale' => 'en', 'timezone' => 'UTC', 'domain' => null,
                'default_backup_interval' => 1800, 'default_timeout' => 30,
                'full_backup_retention_days' => 90, 'collection_concurrency' => 5,
                'api_addresses' => '192.0.2.10, 2001:db8::10',
            ])->assertSessionHasNoErrors();
        }
        $this->assertSame(['192.0.2.10', '2001:db8::10'], Organization::query()->firstOrFail()->api_addresses);
        $this->assertDatabaseHas('audit_events', ['action' => 'system.api_addresses.updated']);
    }
}
