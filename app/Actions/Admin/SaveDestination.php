<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Models\ApiApprovalRequest;
use App\Models\BackupDestination;
use App\Models\User;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class SaveDestination implements ApprovableAction
{
    public function __construct(private readonly CreateDestination $create, private readonly UpdateDestination $update) {}

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $request = ApprovalInput::request($approval, $requester);
        try {
            if ($approval->subject_type === null) {
                $destination = $this->create->handle($request);
            } else {
                $destination = ApprovalInput::subject($approval, BackupDestination::class);
                $this->update->handle($request, $destination);
            }
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return ['destination_id' => $destination->id];
    }
}
