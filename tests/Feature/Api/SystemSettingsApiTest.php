<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalStatus;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\Organization;
use App\Models\User;
use App\Services\ApprovalService;
use App\Services\CaddyTlsConfigService;
use App\Services\OxidizedEngineConfigService;

class SystemSettingsApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/system', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['system:read', 'system:write']);
        $this->api('GET', '/system', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['system:read', 'system:write']);
        $path = '/system';
        $url = $path;
        $this->api('GET', $path, $token)->assertOk()->assertJsonStructure(['data' => ['dangerous_features', 'canonical_url']]);
        $this->api('PATCH', $path, $token, ['dangerous_features' => ['x' => true]])->assertStatus(422);
        $this->assertContains($this->api('PATCH', $path.'/dangerous-features/x', $token)->status(), [404, 405]);
        $this->mock(CaddyTlsConfigService::class, fn ($mock) => $mock->shouldReceive('configure')->andReturn(false));
        $this->mock(OxidizedEngineConfigService::class, fn ($mock) => $mock->shouldReceive('configure'));
        $this->api('PATCH', $path, $token, ['name' => 'Changed'])->assertAccepted()->assertJsonPath('data.action', 'system.update');
        $this->approve($actor);
        $this->assertSame('Changed', Organization::query()->firstOrFail()->name);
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
