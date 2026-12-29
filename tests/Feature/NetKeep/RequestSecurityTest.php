<?php

namespace Tests\Feature\NetKeep;

use App\Enums\DangerousFeature;
use App\Enums\UserRole;
use App\Models\Organization;
use App\Models\User;
use App\Services\CaddyTlsConfigService;
use App\Services\DangerousFeatureService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Inertia\Testing\AssertableInertia;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class RequestSecurityTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string}> */
    public static function ipHosts(): array
    {
        return ['IPv4' => ['127.0.0.1'], 'IPv6' => ['[2001:db8::10]']];
    }

    public function test_tls_activation_recognizes_only_the_certificate_for_the_selected_ip(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.caddy_data_path' => $root]);
        $tls = app(CaddyTlsConfigService::class);
        $origin = 'https://[2001:db8::10]:8443';
        $certificate = $root.'/certificates/local/2001-db8--10/2001-db8--10.crt';
        File::ensureDirectoryExists(dirname($certificate));
        File::put($certificate, '');
        $this->assertFalse($tls->isReady($origin));
        File::put($certificate, 'fixture');
        $this->assertTrue($tls->isReady($origin));
        $this->assertFalse($tls->isReady('https://[2001:db8::11]'));
        $this->assertFalse($tls->isReady('https://127.0.0.1'));
    }

    public function test_setup_uses_one_pair_of_brackets_for_an_ipv6_request_host(): void
    {
        $organization = Organization::query()->firstOrFail();
        $organization->update(['setup_completed_at' => null]);
        $owner = User::factory()->create(['role' => UserRole::Owner]);

        $this->actingAs($owner)->post('http://[2001:db8::10]:8080/setup', [
            'name' => 'Test Network',
            'locale' => 'en',
            'timezone' => 'UTC',
            'default_backup_interval' => 3600,
            'default_timeout' => 20,
            'full_backup_retention_days' => 0,
        ])->assertRedirect('https://[2001:db8::10]/dashboard');

        $this->assertSame('https://[2001:db8::10]', $organization->refresh()->canonical_url);
    }

    public function test_setup_submitted_by_ip_leaves_for_the_canonical_origin_with_a_full_visit(): void
    {
        $organization = Organization::query()->firstOrFail();
        $organization->update(['setup_completed_at' => null]);
        $owner = User::factory()->create(['role' => UserRole::Owner]);

        $this->actingAs($owner)
            ->withHeaders(['X-Inertia' => 'true'])
            ->post('http://192.0.2.10/setup', [
                'name' => 'Test Network',
                'locale' => 'en',
                'timezone' => 'UTC',
                'canonical_url' => 'https://netkeep.example',
                'default_backup_interval' => 3600,
                'default_timeout' => 20,
                'full_backup_retention_days' => 0,
            ])
            ->assertStatus(409)
            ->assertHeader('X-Inertia-Location', 'https://netkeep.example/dashboard');
    }

    #[DataProvider('ipHosts')]
    public function test_recovery_page_opened_by_ip_loads_assets_from_the_same_origin(string $host): void
    {
        Organization::query()->firstOrFail()->update([
            'canonical_url' => 'https://netkeep.example',
        ]);

        $this->get("http://{$host}/")
            ->assertOk()
            ->assertSee('href="/build/assets/', false)
            ->assertDontSee('https://netkeep.example/build/', false);
    }

    #[DataProvider('ipHosts')]
    public function test_http_ip_login_is_blocked_after_canonical_setup(string $host): void
    {
        Organization::query()->firstOrFail()->update([
            'canonical_url' => 'https://netkeep.example',
        ]);

        $this->get("http://{$host}/login")
            ->assertRedirect('/');

        $this->get("http://{$host}/")
            ->assertOk();
    }

    #[DataProvider('ipHosts')]
    public function test_canonical_ip_redirects_to_https_in_safe_mode(string $host): void
    {
        Organization::query()->firstOrFail()->update([
            'canonical_url' => "https://{$host}",
        ]);

        $this->get("http://{$host}/login")
            ->assertRedirect("https://{$host}/login")
            ->assertStatus(308);
    }

    public function test_internal_caddy_approval_remains_available_for_canonical_ip(): void
    {
        Organization::query()->firstOrFail()->update([
            'canonical_url' => 'https://127.0.0.1',
        ]);

        $this->get('http://127.0.0.1/internal/caddy/ask?domain=127.0.0.1')
            ->assertOk();
    }

    #[DataProvider('ipHosts')]
    public function test_dangerous_http_ip_login_uses_a_separate_short_session(string $host): void
    {
        $organization = Organization::query()->firstOrFail();
        $organization->update(['canonical_url' => 'https://netkeep.example']);
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        app(DangerousFeatureService::class)->set(
            DangerousFeature::HttpIpLogin,
            true,
            $owner,
        );

        $this->get("http://{$host}/login")
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('auth/login')
                ->where('unsafeHttpIpLogin', true));

        $this->assertSame(5, config('session.lifetime'));
        $this->assertTrue(config('session.expire_on_close'));
        $this->assertSame('netkeep_recovery_session', config('session.cookie'));
        $this->assertFalse(config('session.secure'));

        $this->get("https://{$host}/login")->assertOk();
        $this->assertTrue(config('session.secure'));
        $this->assertSame('netkeep_session', config('session.cookie'));
    }

    public function test_untrusted_hostname_is_rejected(): void
    {
        Organization::query()->firstOrFail()->update([
            'canonical_url' => 'https://netkeep.example',
        ]);

        $this->get('http://attacker.example/')
            ->assertStatus(400);
    }
}
