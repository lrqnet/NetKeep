<?php

namespace App\Http\Controllers\Api\V1\Concerns;

use App\Enums\ApprovalAction;
use App\Http\Resources\V1\ApprovalResource;
use App\Models\User;
use App\Services\ApprovalService;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

trait RequestsApproval
{
    /**
     * Records a sensitive operation for a person to approve in the panel and answers 202 Accepted.
     *
     * @param  array<string, mixed>  $payload
     */
    protected function requestApproval(Request $request, ApprovalAction $action, ?Model $subject, array $payload = []): JsonResponse
    {
        $reason = $request->validate(['reason' => ['nullable', 'string', 'max:500']])['reason'] ?? null;
        /** @var User $user */
        $user = $request->user();
        $approval = app(ApprovalService::class)->request($action, $user, $subject, $payload, $reason, $request);

        return (new ApprovalResource($approval))
            ->response()
            ->setStatusCode(202)
            ->header('Location', route('api.approvals.show', $approval));
    }
}
