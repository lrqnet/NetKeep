<?php

namespace App\Actions\Devices;

use App\Actions\Approvals\ApprovableAction;
use App\Models\ApiApprovalRequest;
use App\Models\User;

class ForceCollection implements ApprovableAction
{
    public function __construct(private readonly RequestCollection $collection) {}

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $device = DeviceApprovalSnapshot::device($approval);
        $run = $this->collection->handle($device, $requester, true);

        return ['collection_run' => $run->uuid];
    }
}
