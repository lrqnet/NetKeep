<?php

namespace App\Actions\Inventory;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\DeviceApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\CustomModel;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CustomModelPublisher;
use App\Services\DeviceApprovalService;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;

final class PublishCustomModel implements ApprovableAction
{
    public function __construct(
        private readonly CustomModelPublisher $publisher,
        private readonly OxidizedClient $oxidized,
        private readonly AuditLogger $audit,
        private readonly DeviceApprovalService $approval,
        private readonly KnownHostsWriter $knownHosts,
    ) {}

    public function handle(CustomModel $model, bool $approved = false): void
    {

        $error = $this->publisher->validate($model);
        if ($error) {
            $model->update(['status' => 'error', 'last_validation_error' => $error]);
            $this->audit->record('model.validation_failed', $model, ['error' => $error]);

            throw new ActionFailed(__('netkeep.models.ruby_invalid', ['error' => $approved ? 'ruby_invalid' : $error]), 422, 'model_validation_failed', true);
        }

        $invalidatedDevices = $this->invalidateAssignedDevices($model);
        if ($invalidatedDevices > 0) {
            $this->knownHosts->write();
            if (! $this->oxidized->reload()) {
                $model->update(['status' => 'error', 'last_validation_error' => __('netkeep.models.engine_unavailable')]);
                $this->audit->record('model.publish_failed', $model, [
                    'engine_pause_failed' => true,
                    'invalidated_devices' => $invalidatedDevices,
                ]);

                throw new ActionFailed(__('netkeep.models.engine_unavailable'), 503, 'engine_unavailable', true);
            }
        }

        $previous = $this->publisher->publish($model);
        if (! $this->oxidized->reload()) {
            $this->publisher->rollback($model, $previous);
            $this->oxidized->reload();
            $model->update(['status' => 'error', 'last_validation_error' => __('netkeep.models.engine_unavailable')]);
            $this->audit->record('model.publish_failed', $model, ['rollback_required' => true]);

            throw new ActionFailed(__('netkeep.models.rollback'), 503, 'model_publish_failed', true);
        }

        $model->update([
            'status' => 'published',
            'published_at' => now(),
            'last_validation_error' => null,
        ]);
        $this->audit->record('model.published', $model, [
            'version' => $model->version,
            'invalidated_devices' => $invalidatedDevices,
        ]);
    }

    private function invalidateAssignedDevices(
        CustomModel $model,
    ): int {
        $devices = Device::query()
            ->where(function ($query) use ($model): void {
                $query
                    ->where('custom_model_id', $model->id)
                    ->orWhere('oxidized_model', $model->slug);
            })
            ->where(function ($query): void {
                $query
                    ->where('enabled', true)
                    ->orWhere('approval_status', DeviceApprovalStatus::Approved);
            })
            ->get();

        foreach ($devices as $device) {
            $device->forceFill(['custom_model_id' => $model->id])->save();
            $this->approval->invalidate($device);
        }

        return $devices->count();
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $model = ModelSource::requestedVersion($approval, $requester);
        $this->handle($model, approved: true);

        return ['model_id' => $model->id, 'version' => $model->version];
    }
}
