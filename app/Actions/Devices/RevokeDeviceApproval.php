<?php

namespace App\Actions\Devices;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\DeviceApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\DeviceApprovalService;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;

class RevokeDeviceApproval implements ApprovableAction
{
    public function __construct(
        private readonly DeviceApprovalService $approval,
        private readonly KnownHostsWriter $knownHosts,
        private readonly OxidizedClient $oxidized,
        private readonly AuditLogger $audit,
    ) {}

    public function handle(Device $device): void
    {
        $this->approval->invalidate($device, DeviceApprovalStatus::Revoked);
        $this->knownHosts->write();
        $this->oxidized->reload();
        $this->audit->record('device.approval_revoked', $device);
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $device = $approval->subject;
        if (! $device instanceof Device) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'not_found');
        }
        $this->handle($device);

        return ['approval_status' => DeviceApprovalStatus::Revoked->value];
    }
}
