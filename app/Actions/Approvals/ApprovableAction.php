<?php

namespace App\Actions\Approvals;

use App\Models\ApiApprovalRequest;
use App\Models\User;

interface ApprovableAction
{
    /**
     * Runs an approved request on behalf of its requester and returns a summary safe to show and audit.
     *
     * @return array<string, mixed>
     */
    public function runApproved(ApiApprovalRequest $approval, User $requester): array;
}
