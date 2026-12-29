<?php

namespace App\Actions\Devices;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\DangerousFeature;
use App\Enums\DeviceApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\CustomModel;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\DangerousFeatureService;
use App\Services\DeviceApprovalService;
use App\Services\DeviceSafetyPolicy;
use App\Services\KnownHostsWriter;
use App\Services\NetworkTargetGuard;
use App\Services\OxidizedClient;
use App\Services\SshHostKeyScanner;

class ApproveDevice implements ApprovableAction
{
    public function __construct(
        private readonly NetworkTargetGuard $targets,
        private readonly SshHostKeyScanner $scanner,
        private readonly DeviceApprovalService $approval,
        private readonly KnownHostsWriter $knownHosts,
        private readonly OxidizedClient $oxidized,
        private readonly AuditLogger $audit,
        private readonly DangerousFeatureService $dangerous,
    ) {}

    public function handle(Device $device, User $actor): Device
    {
        if (! in_array($device->transport, ['ssh', 'telnet'], true) || DeviceSafetyPolicy::blockedApiModel($device->oxidized_model)) {
            throw new ActionFailed(__('netkeep.devices.api_model_blocked'));
        }
        if ($device->transport === 'telnet' && ! $this->dangerous->enabled(DangerousFeature::Telnet)) {
            throw new ActionFailed(__('netkeep.security.telnet_disabled'));
        }
        $customModel = CustomModel::query()->where('slug', $device->oxidized_model)->first();
        if ($customModel && $customModel->status !== 'published') {
            throw new ActionFailed(__('netkeep.models.publish_before_assignment'));
        }
        if ($customModel?->source === 'raw') {
            $this->requireOwner($actor);
            if (! $this->dangerous->enabled(DangerousFeature::RawRuby)) {
                throw new ActionFailed(__('netkeep.models.raw_disabled'));
            }
        }
        if (! $customModel && ! in_array($device->oxidized_model, config('oxidized-security.reviewed_drivers', []), true)) {
            $this->requireOwner($actor);
            if (! $this->dangerous->enabled(DangerousFeature::UnreviewedDrivers)) {
                throw new ActionFailed(__('netkeep.models.driver_not_reviewed'));
            }
        }
        $device->forceFill(['custom_model_id' => $customModel?->id])->save();

        $target = $device->hostname ?: $device->ip_address;
        $addresses = $this->targets->resolve($target);
        $hostKey = null;
        $fingerprint = null;
        if ($device->transport === 'ssh') {
            try {
                $scan = $this->scanner->scan($target, $device->port);
            } catch (\RuntimeException) {
                $this->audit->record('device.approval_failed', $device, [
                    'reason' => 'ssh_host_key_unavailable',
                    'transport' => $device->transport,
                    'port' => $device->port,
                ]);

                throw new ActionFailed(__('netkeep.devices.ssh_host_key_unavailable'), 422, 'ssh_host_key_unavailable', true);
            }
            $hostKey = $scan['keys'];
            $fingerprint = $scan['fingerprint'];
        }

        $approved = $this->approval->approve($device, $actor, $addresses, $hostKey, $fingerprint);
        $this->knownHosts->write();
        if (! $this->oxidized->reload()) {
            $this->approval->invalidate($approved, DeviceApprovalStatus::Revoked);
            $this->knownHosts->write();

            throw new ActionFailed(__('netkeep.devices.approval_engine_failed'), 503, 'engine_unavailable');
        }

        $this->audit->record('device.approved', $approved, [
            'transport' => $approved->transport,
            'port' => $approved->port,
            'driver' => $approved->oxidized_model,
            'ssh_fingerprint' => $fingerprint,
        ]);

        return $approved;
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $device = $approval->subject;
        if (! $device instanceof Device) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'not_found');
        }
        $approved = $this->handle($device, $requester);

        return ['approval_status' => $approved->approval_status->value, 'ssh_fingerprint' => $approved->ssh_host_key_fingerprint];
    }

    private function requireOwner(User $actor): void
    {
        if (! $actor->role->canManageOwnership()) {
            throw new ActionFailed(__('netkeep.api.forbidden'), 403, 'forbidden');
        }
    }
}
