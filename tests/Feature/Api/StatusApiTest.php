<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Services\OxidizedClient;

class StatusApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Viewer, ['devices:read']);
        $this->api('GET', '/status', $wrong)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Viewer, ['status:read']);
        $path = '/status';
        $this->mock(OxidizedClient::class, fn ($mock) => $mock->shouldReceive('health')->andReturn(['ok' => true]));
        $this->api('GET', $path, $token)->assertOk()->assertJsonPath('data.engine.ok', true)->assertJsonStructure(['data' => ['version', 'setup_completed', 'status', 'approval_status', 'coverage', 'last_successful_collection']])->assertJsonMissingPath('data.recentDevices');
    }
}
