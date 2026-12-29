<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalStatus;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use App\Services\ApprovalService;
use App\Services\MailDelivery;
use Illuminate\Support\Facades\Notification;

class UserApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/users', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['users:read', 'users:write']);
        $this->api('GET', '/users', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['users:read', 'users:write']);
        $path = '/users';
        $user = User::factory()->withTwoFactor()->create();
        $url = $path.'/'.$user->id;
        $this->api('GET', $url, $token)->assertOk()->assertJsonPath('data.two_factor_enabled', true)->assertJsonPath('data.passkeys_count', 0)->assertJsonMissingPath('data.password')->assertJsonMissingPath('data.two_factor_secret')->assertJsonMissingPath('data.two_factor_recovery_codes');
        $this->api('PATCH', $url, $token, ['role' => 'owner'])->assertStatus(422);
        $this->api('PATCH', $url, $token, ['role' => 'operator'])->assertAccepted()->assertJsonPath('data.action', 'user.update');
        $this->assertSame(UserRole::Viewer, $user->refresh()->role);
        $this->approve($actor);
        $this->assertSame(UserRole::Operator, $user->refresh()->role);
        $this->api('PATCH', $url, $token, ['is_active' => false])->assertAccepted();
        $user->update(['name' => 'Changed']);
        $this->approve($actor, ApprovalStatus::Failed);
        $this->assertTrue($user->refresh()->is_active);
        $this->assertContains($this->api('POST', $url.'/transfer-ownership', $token)->status(), [404, 405]);
        $this->mock(MailDelivery::class, fn ($mock) => $mock->shouldReceive('available')->andReturn(true));
        Notification::fake();
        $this->api('POST', $path, $token, ['name' => 'Invite', 'email' => 'invite@example.test', 'role' => 'viewer', 'locale' => 'en'])->assertAccepted()->assertJsonPath('data.action', 'user.invite');
        $this->approve($actor);
        $invite = User::query()->where('email', 'invite@example.test')->firstOrFail();
        $this->api('POST', $path.'/'.$invite->id.'/resend-invitation', $token)->assertAccepted()->assertJsonPath('data.action', 'user.resend_invitation');
        $this->approve($actor);
        $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonStructure(['data', 'meta' => ['next_cursor']])->assertDontSee('hidden-value');
        $this->api('GET', $path.'?limit=101', $token)->assertStatus(422)->assertHeader('Content-Type', 'application/problem+json');
        $this->api('GET', $url, $token)->assertOk()->assertHeader('ETag');
        $this->api('PATCH', $url, $token, [], ['If-Match' => '"old"'])->assertStatus(412);
    }

    private function approve(User $actor, ApprovalStatus $expected = ApprovalStatus::Executed): void
    {
        $approval = ApiApprovalRequest::query()->latest('id')->firstOrFail();
        $result = app(ApprovalService::class)->approve($approval, $actor);
        $this->assertSame($expected, $result->status, json_encode($result->result, JSON_THROW_ON_ERROR));
    }
}
