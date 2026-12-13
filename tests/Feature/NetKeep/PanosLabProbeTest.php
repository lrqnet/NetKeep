<?php

namespace Tests\Feature\NetKeep;

use App\Enums\DeviceApprovalStatus;
use App\Enums\UserRole;
use App\Models\AuditEvent;
use App\Models\Device;
use App\Models\User;
use App\Services\DeviceApprovalService;
use App\Services\DeviceSafetyPolicy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Inertia\Testing\AssertableInertia;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PanosLabProbeTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'fictional-lab-secret-key';

    private const ADDRESS = '192.0.2.120';

    protected function setUp(): void
    {
        parent::setUp();
        Http::swap(new Factory);
        Http::preventStrayRequests();
        config([
            'app.debug' => false,
            'netkeep.panos_lab.enabled' => true,
            'netkeep.panos_lab.ips' => [self::ADDRESS],
        ]);
    }

    public function test_verified_https_probe_returns_only_size_and_checksum_and_does_not_record_a_backup(): void
    {
        $device = $this->approved();
        $this->actingAs(User::factory()->create(['role' => UserRole::Administrator]))
            ->withSession(['auth.password_confirmed_at' => time()]);
        $this->get('https://localhost/devices/'.$device->id.'/edit')->assertInertia(
            fn (AssertableInertia $page) => $page->where('panosLabAvailable', true)->where('panosLabReady', true),
        );
        $content = '<config><devices>fictional-restricted-value</devices></config>';
        $options = [];
        Http::fake(function (Request $request, array $settings) use ($content, &$options) {
            $options = $settings;

            return Http::response('<response status="success"><result>'.$content.'</result></response>');
        });
        $this->postJson($this->endpoint($device), $this->payload())
            ->assertOk()
            ->assertExactJson(['ok' => true, 'bytes' => strlen($content), 'sha256' => hash('sha256', $content)])
            ->assertSessionMissing('_old_input');
        $this->assertTrue($options['verify']);
        $this->assertFalse($options['allow_redirects']);
        $this->assertSame('', $options['proxy']);
        Http::assertSentCount(1);
        Http::assertSent(fn (Request $request): bool => $request->url() === 'https://'.self::ADDRESS.'/api/'
            && $request->method() === 'POST'
            && $request->hasHeader('X-PAN-KEY', self::KEY)
            && $request->data() === ['type' => 'config', 'action' => 'show', 'xpath' => '/config']);
        $audit = AuditEvent::query()->where('action', 'device.panos_probe_verified')->sole();
        $this->assertSame(['bytes' => strlen($content)], $audit->metadata);
        $this->assertStringNotContainsString(self::KEY, $audit->toJson());
        $this->assertDatabaseCount('backup_runs', 0);
        $this->assertDatabaseCount('collection_runs', 0);
        $this->assertNull($device->refresh()->last_backup_at);
    }

    public function test_opt_in_alone_never_enables_a_production_probe(): void
    {
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()]);
        $device = $this->approved();
        $csrf = bin2hex(random_bytes(20));
        $this->withSession(['_token' => $csrf])->withHeader('X-CSRF-TOKEN', $csrf);
        $this->app->instance('env', 'production');
        try {
            $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        } finally {
            $this->app->instance('env', 'testing');
        }
        Http::assertNothingSent();
    }

    public function test_endpoint_is_hidden_for_insecure_ui_debug_or_missing_opt_in(): void
    {
        $device = $this->approved();
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()]);
        $this->postJson(str_replace('https:', 'http:', $this->endpoint($device)), $this->payload())->assertNotFound();
        config(['netkeep.panos_lab.enabled' => false]);
        $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        config(['netkeep.panos_lab.enabled' => true, 'app.debug' => true]);
        $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        Http::assertNothingSent();
    }

    public function test_explicit_ip_approval_and_lab_allowlist_are_both_required(): void
    {
        $device = $this->approved();
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()]);
        config(['netkeep.panos_lab.ips' => []]);
        $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        config(['netkeep.panos_lab.ips' => [self::ADDRESS]]);
        $device->update(['approved_resolved_addresses' => ['192.0.2.121']]);
        $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        $device->update(['approved_resolved_addresses' => [self::ADDRESS], 'approval_fingerprint' => 'stale']);
        $this->postJson($this->endpoint($device), $this->payload())->assertNotFound();
        Http::assertNothingSent();
    }

    public function test_key_is_never_sent_or_flashed_without_permission_confirmation_and_dedicated_key_consent(): void
    {
        $device = $this->approved();
        foreach ([UserRole::Viewer, UserRole::Operator] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]))
                ->postJson($this->endpoint($device), $this->payload())->assertForbidden();
        }
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->postJson($this->endpoint($device), $this->payload())->assertStatus(423)->assertSessionMissing('_old_input');
        $this->withSession(['auth.password_confirmed_at' => time()])
            ->postJson($this->endpoint($device), ['dedicated_read_only_key' => false] + $this->payload())
            ->assertUnprocessable()->assertSessionMissing('_old_input')->assertDontSee(self::KEY);
        $this->postJson($this->endpoint($device), ['password' => self::KEY."\r\ninvalid"] + $this->payload())
            ->assertUnprocessable()->assertSessionMissing('_old_input');
        Http::assertNothingSent();
    }

    #[DataProvider('invalidResponses')]
    public function test_redirects_errors_and_unsafe_xml_fail_without_exposing_body_or_key(int $status, string $body): void
    {
        $device = $this->approved();
        Http::fake(fn () => Http::response($body, $status, ['Location' => 'https://example.invalid']));
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()])
            ->postJson($this->endpoint($device), $this->payload())
            ->assertStatus(502)->assertExactJson(['ok' => false])->assertSessionMissing('_old_input');
        Http::assertSentCount(1);
        $audit = AuditEvent::query()->where('action', 'device.panos_probe_failed')->sole();
        $this->assertStringNotContainsString(self::KEY, $audit->toJson());
        $this->assertStringNotContainsString('private-marker', $audit->toJson());
    }

    public function test_approval_and_allowlist_do_not_override_internal_target_protection(): void
    {
        Http::fake();
        $device = $this->approved();
        $device->update(['ip_address' => '127.0.0.1', 'approved_resolved_addresses' => ['127.0.0.1']]);
        $device->update(['approval_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device)]);
        config(['netkeep.panos_lab.ips' => ['127.0.0.1']]);
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()])
            ->postJson($this->endpoint($device), ['confirm_address' => '127.0.0.1'] + $this->payload())
            ->assertStatus(502)->assertExactJson(['ok' => false]);
        Http::assertNothingSent();
    }

    public function test_certificate_failure_does_not_retry_or_expose_transport_details(): void
    {
        $device = $this->approved();
        $attempts = 0;
        Http::fake(function () use (&$attempts): never {
            $attempts++;

            throw new ConnectionException('certificate error '.self::KEY);
        });
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]))
            ->withSession(['auth.password_confirmed_at' => time()])
            ->postJson($this->endpoint($device), $this->payload())
            ->assertStatus(502)->assertExactJson(['ok' => false])->assertSessionMissing('_old_input');
        $this->assertSame(1, $attempts);
        $this->assertStringNotContainsString(self::KEY, AuditEvent::query()->get()->toJson());
    }

    /** @return array<string, array{int,string}> */
    public static function invalidResponses(): array
    {
        return [
            'redirect' => [302, 'private-marker'],
            'API error' => [200, '<response status="error"><result>private-marker</result></response>'],
            'invalid XML' => [200, '<invalid>private-marker'],
            'DTD' => [200, '<!DOCTYPE response><response status="success"><result><config><devices/></config></result></response>'],
        ];
    }

    public function test_existing_api_devices_and_sandbox_overrides_are_excluded_even_as_reviewed_drivers(): void
    {
        config([
            'netkeep.oxidized.token' => 'internal-test-token',
            'oxidized-security.reviewed_drivers' => ['panos_api', 'ftd', 'panos'],
        ]);
        foreach (['ftd', 'panos_api'] as $model) {
            $device = $this->approved($model);
            $this->assertFalse(app(DeviceSafetyPolicy::class)->allows($device));
        }
        $this->withHeader('X-NetKeep-Token', 'internal-test-token')
            ->getJson('/internal/oxidized/nodes')->assertOk()->assertJsonCount(1)
            ->assertJsonPath('0.name', '__netkeep_bootstrap__');
        $device = $this->approved();
        Cache::put('netkeep:sandbox-selection', [
            'device_id' => $device->id, 'mode' => 'diagnostic', 'model_slug' => 'ftd',
        ]);
        $this->getJson('/internal/oxidized/sandbox-nodes')->assertOk()->assertJsonPath('0.name', '__netkeep_sandbox_bootstrap__');
        Http::assertNothingSent();
    }

    public function test_device_registration_rejects_http_models_even_when_spelling_varies(): void
    {
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]));
        foreach (['FTD', 'panos_api', 'PanOS-API'] as $model) {
            $this->postJson(route('devices.store'), [
                'name' => 'Test', 'ip_address' => self::ADDRESS, 'port' => 22, 'transport' => 'ssh',
                'oxidized_model' => $model, 'backup_interval' => 3600, 'timeout' => 20,
            ])->assertUnprocessable()->assertJsonValidationErrors('oxidized_model');
        }
        $this->assertDatabaseCount('devices', 0);
    }

    private function approved(string $model = 'panos'): Device
    {
        $ip = match ($model) {
            'ftd' => '192.0.2.130',
            'panos_api' => '192.0.2.131',
            default => self::ADDRESS,
        };
        $device = Device::query()->create([
            'name' => 'Lab-'.$model, 'ip_address' => $ip,
            'port' => 22, 'transport' => 'ssh', 'oxidized_model' => $model,
            'enabled' => true, 'approval_status' => DeviceApprovalStatus::Approved,
            'approved_resolved_addresses' => [$ip],
        ]);
        $device->update(['approval_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device)]);

        return $device;
    }

    private function endpoint(Device $device): string
    {
        return 'https://localhost/devices/'.$device->id.'/panos-lab-probe';
    }

    /** @return array{password:string,confirm_address:string,dedicated_read_only_key:true} */
    private function payload(): array
    {
        return [
            'password' => self::KEY,
            'confirm_address' => self::ADDRESS,
            'dedicated_read_only_key' => true,
        ];
    }
}
