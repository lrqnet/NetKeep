<?php

namespace App\Actions\Inventory;

use App\Actions\Approvals\ApprovableAction;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\CollectionRun;
use App\Models\User;
use Illuminate\Support\Facades\URL;

final class ExportTrace implements ApprovableAction
{
    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $run = $approval->subject;
        if (! $run instanceof CollectionRun || ! $approval->api_token_id || ! $run->artifacts()->where('type', 'raw_trace')->where('uuid', $approval->payload['artifact_uuid'])->whereNull('purged_at')->where('expires_at', '>', now())->exists()) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'trace_unavailable');
        }

        return ['download_url' => URL::temporarySignedRoute('api.runs.download', now()->addMinutes(15), ['run' => $run, 'approval' => $approval], absolute: false)];
    }
}
