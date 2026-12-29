<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Models\User;
use App\Services\DeviceApprovalService;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;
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
