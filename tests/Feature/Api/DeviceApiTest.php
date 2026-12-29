<?php

namespace Tests\Feature\Api;

use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Jobs\DispatchCollections;
use App\Models\Device;
use App\Models\User;
use App\Services\DeviceApprovalService;
use Illuminate\Support\Facades\Queue;

class DeviceApiTest extends ApiTestCase
{
    /** @return array<string, mixed> */
    private function payload(array $overrides = []): array
    {
        return [
            'name' => 'core-01',
            'ip_address' => '192.0.2.10',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'tags' => ['core', 'lab'],
            ...$overrides,
        ];
    }

    private function device(array $attributes = []): Device
    {
        return Device::query()->create([
            'name' => 'edge-01',
            'ip_address' => '192.0.2.11',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => false,
            'status' => DeviceStatus::Pending,
            'approval_status' => DeviceApprovalStatus::Pending,
            'password_override' => 'fictional-secret',
            ...$attributes,
        ]);
    }

    public function test_devices_are_created_pending_and_never_expose_secrets(): void
    {
        [, $token] = $this->tokenFor(UserRole::Operator, ['devices:write', 'devices:read']);

        $response = $this->api('POST', '/devices', $token, $this->payload(['password_override' => 'fictional-secret']))
            ->assertCreated()
            ->assertHeader('ETag')
            ->assertJsonPath('data.name', 'core-01')
            ->assertJsonPath('data.approval_status', 'pending')
            ->assertJsonPath('data.enabled', false)
            ->assertJsonPath('data.has_password_override', true)
            ->assertJsonPath('data.tags', ['core', 'lab']);

        $this->assertStringNotContainsString('fictional-secret', (string) $response->getContent());
        $this->assertNotNull($response->headers->get('Location'));
    }

    public function test_validation_errors_use_the_problem_format(): void
    {
        [, $token] = $this->tokenFor(UserRole::Operator, ['devices:write']);

        $this->api('POST', '/devices', $token, $this->payload(['ip_address' => 'not-an-ip']))
            ->assertUnprocessable()
            ->assertHeader('Content-Type', 'application/problem+json')
            ->assertJsonPath('code', 'validation_failed')
            ->assertJsonStructure(['errors' => ['ip_address']]);
    }

    public function test_viewers_read_devices_without_network_details(): void
    {
        $this->device();
        [, $token] = $this->tokenFor(UserRole::Viewer, ['devices:read']);

        $this->api('GET', '/devices', $token)
            ->assertOk()
            ->assertJsonPath('data.0.name', 'edge-01')
            ->assertJsonMissingPath('data.0.ip_address')
            ->assertJsonStructure(['data', 'links', 'meta' => ['next_cursor', 'per_page']]);
    }

    public function test_cursor_pagination_walks_every_device_once(): void
    {
        foreach (range(1, 5) as $index) {
            $this->device(['name' => "edge-{$index}", 'ip_address' => "192.0.2.{$index}"]);
        }
        [, $token] = $this->tokenFor(UserRole::Viewer, ['devices:read']);

        $first = $this->api('GET', '/devices?limit=3', $token)->assertOk();
        $cursor = $first->json('meta.next_cursor');
        $second = $this->api('GET', '/devices?limit=3&cursor='.$cursor, $token)->assertOk();

        $names = [...$first->json('data.*.name'), ...$second->json('data.*.name')];
        $this->assertSame(['edge-1', 'edge-2', 'edge-3', 'edge-4', 'edge-5'], $names);
        $this->assertNull($second->json('meta.next_cursor'));
    }

    public function test_partial_updates_keep_other_fields_and_honour_if_match(): void
    {
        $device = $this->device();
        [, $token] = $this->tokenFor(UserRole::Operator, ['devices:write', 'devices:read']);
        $etag = $this->api('GET', "/devices/{$device->id}", $token)->assertOk()->headers->get('ETag');

        $this->api('PATCH', "/devices/{$device->id}", $token, ['timeout' => 45], ['If-Match' => '"stale"'])
            ->assertStatus(412)
            ->assertJsonPath('code', 'precondition_failed');

        $this->api('PATCH', "/devices/{$device->id}", $token, ['timeout' => 45], ['If-Match' => (string) $etag])
            ->assertOk()
            ->assertJsonPath('data.timeout', 45)
            ->assertJsonPath('data.name', 'edge-01');
        $this->assertSame('fictional-secret', $device->refresh()->password_override);
    }

    public function test_deleting_a_device_keeps_its_history(): void
    {
        $device = $this->device();
        [, $token] = $this->tokenFor(UserRole::Operator, ['devices:write']);

        $this->api('DELETE', "/devices/{$device->id}", $token)->assertNoContent();
        $this->assertSoftDeleted($device);
    }

    public function test_idempotency_keys_replay_the_first_response(): void
    {
        [, $token] = $this->tokenFor(UserRole::Operator, ['devices:write']);
        $headers = ['Idempotency-Key' => 'create-core-01'];

        $first = $this->api('POST', '/devices', $token, $this->payload(), $headers)->assertCreated();
        $this->api('POST', '/devices', $token, $this->payload(), $headers)
            ->assertCreated()
            ->assertHeader('Idempotent-Replayed', 'true')
            ->assertJsonPath('data.id', $first->json('data.id'));
        $this->api('POST', '/devices', $token, $this->payload(['name' => 'other']), $headers)
            ->assertUnprocessable()
            ->assertJsonPath('code', 'idempotency_key_reused');

        $this->assertSame(1, Device::query()->count());
    }

    public function test_operators_queue_collections_and_read_their_history(): void
    {
        Queue::fake();
        $device = $this->device([
            'enabled' => true,
            'status' => DeviceStatus::Healthy,
            'approval_status' => DeviceApprovalStatus::Approved,
        ]);
        app(DeviceApprovalService::class)->approve($device, User::factory()->create(['role' => UserRole::Owner]), ['192.0.2.11'], null, null);
        [, $token] = $this->tokenFor(UserRole::Operator, ['collections:run', 'devices:read']);

        $run = $this->api('POST', "/devices/{$device->id}/collections", $token)
            ->assertAccepted()
            ->assertJsonPath('data.trigger', 'manual')
            ->json('data.uuid');
        Queue::assertPushed(DispatchCollections::class);

        $this->api('GET', "/devices/{$device->id}/collections", $token)
            ->assertOk()
            ->assertJsonPath('data.0.uuid', $run);
    }
}
