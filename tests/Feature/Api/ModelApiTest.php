<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalStatus;
use App\Enums\UserRole;
use App\Jobs\TestCustomModel;
use App\Models\ApiApprovalRequest;
use App\Services\ApprovalService;
use App\Services\CustomModelPublisher;
use App\Services\OxidizedClient;
use Illuminate\Support\Facades\Queue;

class ModelApiTest extends ApiTestCase
{
    use CreatesInventoryDevice;

    public function test_access_requires_role_and_scope(): void
    {
        [, $viewer] = $this->tokenFor(UserRole::Viewer, ['models:read']);
        [, $admin] = $this->tokenFor(UserRole::Administrator, ['status:read']);
        foreach ([$viewer, $admin] as $token) {
            $this->api('GET', '/models', $token)->assertForbidden();
        }
    }

    public function test_model_approvals_bind_the_version_and_validate_device(): void
    {
        Queue::fake();
        [$admin, $token] = $this->tokenFor(UserRole::Administrator, ['models:read', 'models:write']);
        $this->api('POST', '/models', $token)->assertUnprocessable();
        $created = $this->api('POST', '/models', $token, ['name' => 'Lab', 'slug' => 'lab', 'source' => 'guided', 'base_model' => 'ios', 'definition' => ['commands' => ['show running-config']]])->assertCreated();
        $path = '/models/'.$created->json('data.id');
        $this->api('GET', '/models?limit=1', $token)->assertOk();
        $this->api('GET', $path, $token)->assertOk()->assertHeader('ETag');
        $this->api('POST', $path.'/publish', $token)->assertAccepted();
        $this->api('PATCH', $path, $token, ['name' => 'New'], ['If-Match' => 'bad'])->assertStatus(412);
        $this->api('PATCH', $path, $token, ['name' => 'New'], ['If-Match' => $created->headers->get('ETag')])->assertOk();
        $service = app(ApprovalService::class);
        $this->assertSame('model_version_changed', $service->approve(ApiApprovalRequest::firstOrFail(), $admin)->result['code']);
        $device = $this->approvedDevice();
        $device->update(['oxidized_model' => 'lab']);
        $publisher = $this->mock(CustomModelPublisher::class);
        $publisher->shouldReceive('validate')->twice()->andReturnNull();
        $publisher->shouldReceive('publish')->once()->andReturnNull();
        $this->mock(OxidizedClient::class)->shouldReceive('reload')->andReturnTrue();
        $this->api('POST', $path.'/test', $token, ['device_id' => $device->id])->assertAccepted();
        Queue::assertNotPushed(TestCustomModel::class);
        $this->assertSame(ApprovalStatus::Executed, $service->approve(ApiApprovalRequest::latest('id')->firstOrFail(), $admin)->status);
        Queue::assertPushed(TestCustomModel::class, fn ($job) => $job->expectedVersion === 2);
        $device->update(['oxidized_model' => 'ios']);
        $this->api('POST', $path.'/publish', $token)->assertAccepted();
        $this->assertSame(ApprovalStatus::Executed, $service->approve(ApiApprovalRequest::latest('id')->firstOrFail(), $admin)->status);
        $this->api('DELETE', $path, $token, [], ['If-Match' => '*'])->assertUnprocessable();
        $this->api('POST', '/dangerous-features', $token)->assertNotFound();
    }
}
