<?php

namespace App\Actions\Inventory;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\DeviceApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Jobs\TestCustomModel;
use App\Models\ApiApprovalRequest;
use App\Models\CustomModel;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CustomModelPublisher;

final class QueueModelTest implements ApprovableAction
{
    public function __construct(private readonly CustomModelPublisher $publisher, private readonly AuditLogger $audit) {}

    public function handle(CustomModel $model, int $deviceId, ?int $expectedVersion = null): void
    {

        $device = Device::query()
            ->find($deviceId);
        if (! ($device && $device->enabled
            && $device->approval_status === DeviceApprovalStatus::Approved
            && $device->oxidized_model === $model->slug)) {
            throw new ActionFailed(__('netkeep.models.assign_before_test'), 422, 'model_device_invalid');
        }

        if ($error = $this->publisher->validate($model)) {
            $model->update([
                'last_test_status' => 'failed',
                'last_test_message' => $error,
                'last_tested_at' => now(),
            ]);

            throw new ActionFailed(__('netkeep.models.ruby_invalid', ['error' => $expectedVersion !== null ? 'ruby_invalid' : $error]), 422, 'model_validation_failed', true);
        }

        TestCustomModel::dispatch($model->id, $device->id, $expectedVersion);
        $this->audit->record('model.test_queued', $model, ['device_id' => $device->id]);
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $model = ModelSource::requestedVersion($approval, $requester);
        $this->handle($model, (int) $approval->payload['device_id'], $model->version);

        return ['model_id' => $model->id, 'version' => $model->version];
    }
}
