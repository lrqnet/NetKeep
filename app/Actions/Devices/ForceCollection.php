<?php

namespace App\Actions\Devices;

use App\Actions\Approvals\ApprovableAction;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Models\User;

class ForceCollection implements ApprovableAction
{
    public function __construct(private readonly RequestCollection $collection) {}

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $device = $approval->subject;
        if (! $device instanceof Device) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'not_found');
        }
        $run = $this->collection->handle($device, $requester, true);

        return ['collection_run' => $run->uuid];
    }
}
