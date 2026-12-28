<?php

namespace Tests\Feature\NetKeep;

use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Models\Device;
use App\Models\Organization;
use App\Models\User;
use App\Services\CanonicalUrlService;
use App\Services\CollectionOrchestrator;
use App\Services\CollectionRequestService;
use App\Services\DeviceApprovalService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\ValidationException;
use Mockery;
use Tests\TestCase;

class SecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_hsts_is_sent_only_over_https_on_the_canonical_domain(): void
    {
        Organization::query()->firstOrFail()->update(['canonical_url' => 'https://netkeep.example']);

        $this->get('https://netkeep.example/login')
            ->assertHeader('Strict-Transport-Security', 'max-age=15552000');
        $this->get('https://127.0.0.1/')
            ->assertHeaderMissing('Strict-Transport-Security');
        $this->get('http://127.0.0.1/')
            ->assertHeaderMissing('Strict-Transport-Security');
    }

    public function test_hsts_is_not_sent_when_the_canonical_origin_is_an_ip_address(): void
    {
        Organization::query()->firstOrFail()->update(['canonical_url' => 'https://127.0.0.1']);

        $this->get('https://127.0.0.1/')->assertHeaderMissing('Strict-Transport-Security');
    }

    public function test_canonical_url_is_read_again_after_the_organization_changes(): void
    {
        $organization = Organization::query()->firstOrFail();
        $organization->update(['canonical_url' => 'https://first.example']);
        $urls = app(CanonicalUrlService::class);
        $this->assertSame('https://first.example', $urls->url());

        $organization->update(['canonical_url' => 'https://second.example']);

        $this->assertSame('https://second.example', app(CanonicalUrlService::class)->url());
    }

    public function test_remember_me_lasts_thirty_days(): void
    {
        $user = User::factory()->create();

        $response = $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'password',
            'remember' => 'on',
        ])->assertRedirect();

        $cookie = $response->getCookie(Auth::guard('web')->getRecallerName(), false);
        $this->assertNotNull($cookie);
        $this->assertEqualsWithDelta(now()->addDays(30)->getTimestamp(), $cookie->getExpiresTime(), 60);
    }

    public function test_upgrade_clears_remember_tokens_issued_with_the_old_lifetime(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['remember_token' => 'issued-for-400-days'])->save();

        (require database_path('migrations/2026_12_27_000001_expire_long_lived_remember_tokens.php'))->up();

        $this->assertNull($user->refresh()->remember_token);
    }

    public function test_private_storage_is_not_served_over_http(): void
    {
        $this->assertFalse(Route::has('storage.local'));
        $this->assertFalse(Route::has('storage.local.upload'));
    }

    public function test_changing_an_account_email_signs_that_account_out_everywhere(): void
    {
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $target = User::factory()->create(['role' => UserRole::Viewer, 'email' => 'viewer@example.com']);
        $target->forceFill(['remember_token' => 'remembered-token'])->save();
        DB::table('sessions')->insert([
            'id' => 'target-session',
            'user_id' => $target->id,
            'payload' => '',
            'last_activity' => time(),
        ]);

        $this->actingAs($admin)
            ->withSession(['auth.password_confirmed_at' => time()])
            ->put("/users/{$target->id}", [
                'name' => $target->name,
                'email' => 'new-address@example.com',
                'role' => UserRole::Viewer->value,
                'locale' => 'en',
                'is_active' => true,
            ])->assertRedirect();

        $this->assertSame(0, DB::table('sessions')->where('user_id', $target->id)->count());
        $this->assertNull($target->refresh()->remember_token);
    }

    public function test_outdated_password_hashes_are_upgraded_at_sign_in(): void
    {
        $user = User::factory()->create();
        $outdated = password_hash('Correct-Horse-2026!', PASSWORD_BCRYPT, ['cost' => 5]);
        DB::table('users')->where('id', $user->id)->update(['password' => $outdated]);
        $this->assertTrue(Hash::needsRehash($outdated));

        $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'Correct-Horse-2026!',
        ])->assertRedirect();

        $stored = (string) DB::table('users')->where('id', $user->id)->value('password');
        $this->assertNotSame($outdated, $stored);
        $this->assertFalse(Hash::needsRehash($stored));
        $this->assertTrue(Hash::check('Correct-Horse-2026!', $stored));
    }

    public function test_expired_password_confirmation_returns_to_the_page_after_confirming(): void
    {
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $device = $this->approvedDevice();
        $stale = now()->subMinutes(10)->timestamp;

        $this->actingAs($admin)
            ->withSession(['auth.password_confirmed_at' => $stale, '_previous' => ['url' => url('/devices')]])
            ->post("/devices/{$device->id}/force-collect", ['risk_confirmation' => 'FORCE'])
            ->assertRedirect(route('password.confirm'))
            ->assertSessionHas('url.intended', url('/devices'));

        $this->actingAs($admin)
            ->withSession(['auth.password_confirmed_at' => $stale])
            ->postJson("/devices/{$device->id}/force-collect", ['risk_confirmation' => 'FORCE'])
            ->assertStatus(423);
    }

    public function test_unexpected_scheduling_errors_are_reported_and_cooldowns_are_not(): void
    {
        Exceptions::fake();
        $this->approvedDevice('192.0.2.30');
        $this->approvedDevice('192.0.2.31');
        $requests = Mockery::mock(CollectionRequestService::class);
        $requests->shouldReceive('request')->once()->ordered()
            ->with(Mockery::type(Device::class), CollectionTrigger::Scheduled)
            ->andThrow(ValidationException::withMessages(['device' => 'cooldown']));
        $requests->shouldReceive('request')->once()->ordered()
            ->with(Mockery::type(Device::class), CollectionTrigger::Scheduled)
            ->andThrow(new \RuntimeException('database_unavailable'));
        $this->app->instance(CollectionRequestService::class, $requests);

        app(CollectionOrchestrator::class)->tick();

        Exceptions::assertReported(fn (\RuntimeException $error): bool => $error->getMessage() === 'database_unavailable');
        Exceptions::assertNotReported(ValidationException::class);
    }

    private function approvedDevice(string $ip = '192.0.2.20'): Device
    {
        $device = Device::query()->create([
            'name' => 'device-'.str_replace('.', '-', $ip),
            'ip_address' => $ip,
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => false,
            'status' => DeviceStatus::Pending,
            'approval_status' => DeviceApprovalStatus::Pending,
            'approved_resolved_addresses' => [$ip],
            'next_collection_at' => null,
        ]);
        $device->forceFill([
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
            'approval_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device),
        ])->save();

        return $device;
    }
}
