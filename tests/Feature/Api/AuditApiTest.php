<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Models\AuditEvent;

class AuditApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/audit', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['audit:read']);
        $this->api('GET', '/audit', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['audit:read']);
        $path = '/audit';
        foreach (['admin.a', 'admin.b', 'other'] as $action) {
            AuditEvent::query()->create(['action' => $action, 'origin' => 'api', 'api_token_id' => $actor->tokens()->firstOrFail()->id, 'metadata' => ['secret' => 'hidden-value']]);
        }
        $this->api('GET', $path.'?action=admin&origin=api&limit=1&api_token_id='.$actor->tokens()->firstOrFail()->id, $token)->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.action', 'admin.b')->assertDontSee('hidden-value')->assertJsonPath('meta.next_cursor', fn ($value) => is_string($value));
        $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonStructure(['data', 'meta' => ['next_cursor']])->assertDontSee('hidden-value');
        $this->api('GET', $path.'?limit=101', $token)->assertStatus(422)->assertHeader('Content-Type', 'application/problem+json');
    }
}
