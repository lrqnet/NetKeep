<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Services\NotificationSender;

class NotificationChannelApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/notifications/channels', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['notifications:read', 'notifications:write']);
        $this->api('GET', '/notifications/channels', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['notifications:read', 'notifications:write']);
        $path = '/notifications/channels';
        $created = $this->api('POST', $path, $token, ['type' => 'resend', 'name' => 'Demo', 'events' => ['change'], 'config' => ['api_key' => 'hidden-value', 'from' => 'a@example.test', 'to' => 'b@example.test']])->assertCreated()->assertJsonPath('data.has_api_key', true)->assertDontSee('hidden-value');
        $url = $path.'/'.$created->json('data.id');
        $this->api('PATCH', $url, $token, ['enabled' => false])->assertOk()->assertJsonPath('data.enabled', false);
        $this->api('PATCH', $url, $token, ['replacement' => 'hidden-value'])->assertStatus(423);
        $this->mock(NotificationSender::class, fn ($mock) => $mock->shouldReceive('send')->once());
        $this->api('POST', $url.'/test', $token)->assertOk()->assertJsonPath('data.last_test_succeeded', true);
        $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonStructure(['data', 'meta' => ['next_cursor']])->assertDontSee('hidden-value');
        $this->api('GET', $path.'?limit=101', $token)->assertStatus(422)->assertHeader('Content-Type', 'application/problem+json');
        $this->api('GET', $url, $token)->assertOk()->assertHeader('ETag');
        $this->api('PATCH', $url, $token, [], ['If-Match' => '"old"'])->assertStatus(412);
    }
}
