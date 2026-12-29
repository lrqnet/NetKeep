<?php

namespace App\Actions\Inventory;

use App\Actions\Approvals\ApprovableAction;
use App\Actions\Devices\DeviceApprovalSnapshot;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\DeviceDiagnosticService;

final class RequestDiagnostic implements ApprovableAction
{
    public function __construct(private readonly DeviceDiagnosticService $diagnostics, private readonly AuditLogger $audit) {}

    public function handle(Device $device, User $user): string
    {
        $run = $this->diagnostics->request($device, $user);
        $this->audit->record('device.diagnostic_requested', $device, ['collection_run_uuid' => $run->uuid]);

        return $run->uuid;
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $device = DeviceApprovalSnapshot::device($approval);

        return ['collection_run_uuid' => $this->handle($device, $requester)];
    }
}
