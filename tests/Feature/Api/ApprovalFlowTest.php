<?php

namespace Tests\Feature\Api;

use App\Actions\Devices\DeviceApprovalSnapshot;
use App\Actions\OAuth\RevokeOAuthAccess;
use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Models\OAuthClient;
use App\Models\User;
use App\Services\DeviceApprovalService;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;
use App\Support\Api\ApprovalChanges;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Assert;
use Mockery;

class ApprovalFlowTest extends ApiTestCase
{
    private function approvedDevice(): Device
    {
        $device = Device::query()->create([
            'name' => 'edge-01',
            'ip_address' => '192.0.2.11',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => true,
            'status' => DeviceStatus::Healthy,
            'approval_status' => DeviceApprovalStatus::Pending,
        ]);

        return app(DeviceApprovalService::class)->approve(
            $device,
            $this->owner(),
            ['192.0.2.11'],
            null,
            null,
        );
    }

    private function owner(): User
    {
        return User::query()->where('role', UserRole::Owner)->first()
            ?? User::factory()->create(['role' => UserRole::Owner]);
    }

    private function fakeEngine(): void
    {
        $this->mock(OxidizedClient::class, fn ($mock) => $mock->shouldReceive('reload')->andReturn(true));
        $this->mock(KnownHostsWriter::class, fn ($mock) => $mock->shouldReceive('write'));
    }

    private function decide(string $uuid, ?User $approver = null): void
    {
        $this->app['auth']->forgetGuards();
        $this->actingAs($approver ?? $this->owner())
            ->withSession(['auth.password_confirmed_at' => time()])
            ->post("https://netkeep.example.test/approvals/{$uuid}/approve");
    }

    public function test_device_changes_after_the_request_cancel_its_approval(): void
    {
        $this->fakeEngine();
        $pending = Device::query()->create([
            'name' => 'edge-02',
            'ip_address' => '192.0.2.12',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => true,
            'status' => DeviceStatus::Healthy,
            'approval_status' => DeviceApprovalStatus::Pending,
        ]);
        $approved = $this->approvedDevice();
        [, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve', 'collections:run']);
        $approve = $this->api('POST', "/devices/{$pending->id}/approval", $token)->assertAccepted()
            ->assertJsonPath('data.changes.1.field', 'ip_address')
            ->assertJsonPath('data.changes.1.requested', '192.0.2.12')
            ->json('data.id');
        $collect = $this->api('POST', "/devices/{$approved->id}/forced-collections", $token, ['risk_confirmation' => 'FORCE'])->assertAccepted()->json('data.id');
        $pending->forceFill(['ip_address' => '203.0.113.66'])->save();
        $approved->forceFill(['port' => 2222])->save();

        $this->decide($approve);
        $this->decide($collect);

        foreach ([$approve, $collect] as $id) {
            $approval = ApiApprovalRequest::query()->where('uuid', $id)->firstOrFail();
            $this->assertSame(ApprovalStatus::Failed, $approval->status);
            $this->assertSame('precondition_failed', $approval->result['code'] ?? null);
        }
        $this->assertSame(DeviceApprovalStatus::Pending, $pending->refresh()->approval_status);
    }

    public function test_requests_from_the_owner_need_the_owner_to_decide(): void
    {
        $this->fakeEngine();
        $device = $this->approvedDevice();
        $owner = $this->owner();
        $token = $owner->createToken('owner', ['devices:approve'], now()->addDay())->plainTextToken;
        $uuid = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $admin = User::factory()->create(['role' => UserRole::Administrator]);

        $this->withoutVite();
        $this->app['auth']->forgetGuards();
        $this->actingAs($admin)
            ->get('https://netkeep.example.test/approvals')
            ->assertInertia(fn (Assert $page) => $page->where('pending.0.canDecide', false));
        $this->decide($uuid, $admin);
        $this->assertSame(ApprovalStatus::Pending, ApiApprovalRequest::query()->where('uuid', $uuid)->value('status'));

        $this->decide($uuid, $owner);
        $this->assertSame(ApprovalStatus::Executed, ApiApprovalRequest::query()->where('uuid', $uuid)->value('status'));
    }

    public function test_expired_tokens_cannot_have_their_requests_executed(): void
    {
        $device = $this->approvedDevice();
        [$admin, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve']);
        $uuid = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $admin->tokens()->update(['expires_at' => now()->subMinute()]);

        $this->decide($uuid);

        $this->assertSame('token_revoked', ApiApprovalRequest::query()->where('uuid', $uuid)->value('result')['code'] ?? null);
        $this->assertSame(DeviceApprovalStatus::Approved, $device->refresh()->approval_status);
    }

    public function test_oauth_requests_stop_when_the_client_session_is_revoked(): void
    {
        $this->fakeEngine();
        $device = $this->approvedDevice();
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $client = OAuthClient::query()->forceCreate([
            'id' => (string) Str::uuid(),
            'name' => 'Agent',
            'secret' => null,
            'provider' => 'users',
            'redirect_uris' => ['https://agent.example.test/callback'],
            'grant_types' => ['authorization_code', 'refresh_token'],
            'revoked' => false,
        ]);
        $session = (string) Str::random(40);
        DB::table('oauth_access_tokens')->insert([
            'id' => $session,
            'user_id' => $admin->id,
            'client_id' => $client->id,
            'scopes' => '["mcp:use"]',
            'revoked' => false,
            'created_at' => now(),
            'updated_at' => now(),
            'expires_at' => now()->addHour(),
        ]);
        $request = fn (): ApiApprovalRequest => ApiApprovalRequest::query()->create([
            'uuid' => (string) Str::uuid(),
            'action' => ApprovalAction::DeviceRevokeApproval,
            'subject_type' => $device->getMorphClass(),
            'subject_id' => $device->id,
            'payload' => DeviceApprovalSnapshot::capture($device),
            'status' => ApprovalStatus::Pending,
            'requested_by_id' => $admin->id,
            'origin' => 'mcp',
            'oauth_client_id' => $client->id,
            'expires_at' => now()->addMinutes(30),
        ]);
        $revoked = $request();
        $kept = $request();

        app(RevokeOAuthAccess::class)->forUser($admin->id);
        $this->decide($revoked->uuid);
        $this->assertSame('token_revoked', $revoked->refresh()->result['code'] ?? null);

        DB::table('oauth_access_tokens')->where('id', $session)->update(['revoked' => false]);
        $this->decide($kept->uuid);
        $this->assertSame(ApprovalStatus::Executed, $kept->refresh()->status);
    }

    public function test_the_panel_shows_requested_values_without_secrets(): void
    {
        [, $token] = $this->tokenFor(UserRole::Administrator, ['users:write']);
        $target = User::factory()->create(['role' => UserRole::Operator, 'email' => 'alice@example.test']);
        $email = ['field' => 'email', 'requested' => 'mallory@example.test', 'current' => 'alice@example.test', 'secret' => false];
        $changes = $this->api('PATCH', "/users/{$target->id}", $token, ['email' => 'mallory@example.test'])->assertAccepted()->json('data.changes');
        $this->assertContains($email, $changes);

        $this->withoutVite();
        $this->app['auth']->forgetGuards();
        $this->actingAs($this->owner())
            ->get('https://netkeep.example.test/approvals')
            ->assertInertia(fn (Assert $page) => $page->where('pending.0.changes', fn ($listed): bool => collect($listed)->contains($email)));

        $approval = ApiApprovalRequest::query()->latest('id')->firstOrFail();
        $approval->forceFill(['payload' => ['input' => ['config' => ['bucket' => 'netkeep', 'secret_access_key' => 'never-shown']]]])->save();
        $changes = ApprovalChanges::for($approval->refresh());
        $this->assertSame(['field' => 'config.secret_access_key', 'requested' => '••••', 'current' => null, 'secret' => true], $changes[1]);
        $this->assertStringNotContainsString('never-shown', json_encode($changes, JSON_THROW_ON_ERROR));
    }

    public function test_sensitive_actions_only_create_a_pending_request(): void
    {
        $device = $this->approvedDevice();
        [, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve', 'approvals:read']);

        $response = $this->api('DELETE', "/devices/{$device->id}/approval", $token, ['reason' => 'Decommission test'])
            ->assertAccepted()
            ->assertJsonPath('data.action', 'device.revoke_approval')
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.reason', 'Decommission test');

        $this->assertSame(DeviceApprovalStatus::Approved, $device->refresh()->approval_status);
        $this->api('GET', '/approvals/'.$response->json('data.id'), $token)
            ->assertOk()
            ->assertJsonPath('data.status', 'pending');
    }

    public function test_operators_cannot_request_actions_above_their_role(): void
    {
        $device = $this->approvedDevice();
        [, $token] = $this->tokenFor(UserRole::Operator, ['collections:run']);

        $this->api('POST', "/devices/{$device->id}/forced-collections", $token, ['risk_confirmation' => 'FORCE'])
            ->assertForbidden()
            ->assertJsonPath('code', 'insufficient_role');
        $this->assertSame(0, ApiApprovalRequest::query()->count());
    }

    public function test_a_person_approves_in_the_panel_and_the_action_runs_once(): void
    {
        $this->fakeEngine();
        $device = $this->approvedDevice();
        [, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve']);
        $uuid = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $owner = $this->owner();

        $this->app['auth']->forgetGuards();
        $this->actingAs($owner)
            ->withSession(['auth.password_confirmed_at' => time()])
            ->post("https://netkeep.example.test/approvals/{$uuid}/approve")
            ->assertRedirect();

        $approval = ApiApprovalRequest::query()->where('uuid', $uuid)->firstOrFail();
        $this->assertSame(ApprovalStatus::Executed, $approval->status);
        $this->assertSame($owner->id, $approval->decided_by_id);
        $this->assertSame(DeviceApprovalStatus::Revoked, $device->refresh()->approval_status);

        $this->actingAs($owner)
            ->withSession(['auth.password_confirmed_at' => time()])
            ->post("https://netkeep.example.test/approvals/{$uuid}/approve")
            ->assertSessionHas('error');
    }

    public function test_approval_requires_password_confirmation(): void
    {
        $device = $this->approvedDevice();
        [, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve']);
        $uuid = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $owner = $this->owner();

        $this->app['auth']->forgetGuards();
        $this->actingAs($owner)
            ->post("https://netkeep.example.test/approvals/{$uuid}/approve")
            ->assertRedirect();

        $this->assertSame(ApprovalStatus::Pending, ApiApprovalRequest::query()->where('uuid', $uuid)->value('status'));
    }

    public function test_revoked_tokens_cannot_have_their_requests_executed(): void
    {
        $this->fakeEngine();
        $device = $this->approvedDevice();
        [$admin, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve']);
        $uuid = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $admin->tokens()->delete();
        $owner = $this->owner();

        $this->app['auth']->forgetGuards();
        $this->actingAs($owner)
            ->withSession(['auth.password_confirmed_at' => time()])
            ->post("https://netkeep.example.test/approvals/{$uuid}/approve");

        $approval = ApiApprovalRequest::query()->where('uuid', $uuid)->firstOrFail();
        $this->assertSame(ApprovalStatus::Failed, $approval->status);
        $this->assertSame('token_revoked', $approval->result['code'] ?? null);
        $this->assertSame(DeviceApprovalStatus::Approved, $device->refresh()->approval_status);
    }

    public function test_expired_requests_cannot_be_approved_and_rejection_is_final(): void
    {
        $device = $this->approvedDevice();
        [$admin, $token] = $this->tokenFor(UserRole::Administrator, ['devices:approve']);
        $first = $this->api('DELETE', "/devices/{$device->id}/approval", $token)->json('data.id');
        $second = $this->api('POST', "/devices/{$device->id}/approval", $token)->json('data.id');
        ApiApprovalRequest::query()->where('uuid', $first)->update(['expires_at' => now()->subMinute()]);
        $owner = $this->owner();

        $this->app['auth']->forgetGuards();
        $this->actingAs($owner)
            ->withSession(['auth.password_confirmed_at' => time()])
            ->post("https://netkeep.example.test/approvals/{$first}/approve")
            ->assertSessionHas('error');
        $this->actingAs($owner)
            ->post("https://netkeep.example.test/approvals/{$second}/reject")
            ->assertSessionHas('success');

        $this->assertSame(ApprovalStatus::Rejected, ApiApprovalRequest::query()->where('uuid', $second)->value('status'));
        $this->assertSame(ApprovalAction::DeviceApprove, ApiApprovalRequest::query()->where('uuid', $second)->firstOrFail()->action);
        $this->assertSame(1, $admin->tokens()->count());
    }

    protected function tearDown(): void
    {
        Mockery::close();
        parent::tearDown();
    }
}
