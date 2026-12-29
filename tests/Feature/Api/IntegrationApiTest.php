<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Services\InventorySynchronizer;
use App\Services\OutboundUrlGuard;

class IntegrationApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/integrations/inventory', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['integrations:read', 'integrations:write']);
        $this->api('GET', '/integrations/inventory', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['integrations:read', 'integrations:write']);
        $path = '/integrations/inventory';
        $this->mock(OutboundUrlGuard::class, fn ($mock) => $mock->shouldReceive('assertAllowed'));
        $created = $this->api('POST', $path, $token, ['type' => 'netbox', 'name' => 'Demo', 'base_url' => 'https://inventory.example.test', 'sync_interval' => 3600, 'token' => 'hidden-value'])->assertCreated()->assertJsonPath('data.has_token', true)->assertDontSee('hidden-value');
        $url = $path.'/'.$created->json('data.id');
        $this->api('GET', '/integrations/conflicts', $token)->assertOk();
        $this->api('PATCH', $url, $token, ['name' => 'Changed'])->assertOk()->assertJsonPath('data.name', 'Changed')->assertJsonPath('data.has_token', true);
        $this->mock(InventorySynchronizer::class, fn ($mock) => $mock->shouldReceive('sync')->once()->andReturn(['created' => 1]));
        $this->api('POST', $url.'/sync', $token)->assertOk()->assertJsonPath('data.created', 1);
        $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonStructure(['data', 'meta' => ['next_cursor']])->assertDontSee('hidden-value');
        $this->api('GET', $path.'?limit=101', $token)->assertStatus(422)->assertHeader('Content-Type', 'application/problem+json');
        $this->api('GET', $url, $token)->assertOk()->assertHeader('ETag');
        $this->api('PATCH', $url, $token, [], ['If-Match' => '"old"'])->assertStatus(412);
    }
}
