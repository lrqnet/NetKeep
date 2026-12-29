<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;

class UpdateApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Owner, ['devices:read']);
        $this->api('GET', '/updates', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Administrator, ['updates:read']);
        $this->api('GET', '/updates', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Owner, ['updates:read']);
        $path = '/updates';
        $this->api('GET', $path, $token)->assertOk()->assertJsonStructure(['data' => ['current', 'candidate', 'last_attempt_at', 'last_success_at']]);
        $this->api('GET', $path.'/operations', $token)->assertOk()->assertJsonStructure(['data', 'meta']);
        foreach (['check', 'run', 'settings', 'reauthenticate', 'operations/1/acknowledge'] as $suffix) {
            foreach (['POST', 'PATCH', 'PUT'] as $method) {
                $this->assertContains($this->api($method, $path.'/'.$suffix, $token)->status(), [404, 405]);
            }
        }
    }
}
