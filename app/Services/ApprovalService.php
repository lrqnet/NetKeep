<?php

namespace App\Services;

use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\ApiToken;
use App\Models\OAuthClient;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ApprovalService
{
    public const MAX_PENDING_PER_USER = 20;

    public function __construct(private readonly AuditLogger $audit) {}

    /**
     * @param  array<string, mixed>  $payload
     */
    public function request(
        ApprovalAction $action,
        User $requester,
        ?Model $subject,
        array $payload,
        ?string $reason,
        Request $request,
    ): ApiApprovalRequest {
        if (! $requester->role->atLeast($action->requiredRole())) {
            throw new ActionFailed(__('netkeep.api.insufficient_role'), 403, 'insufficient_role');
        }
        $pending = ApiApprovalRequest::query()
            ->where('requested_by_id', $requester->id)
            ->where('status', ApprovalStatus::Pending)
            ->where('expires_at', '>', now())
            ->count();
        if ($pending >= self::MAX_PENDING_PER_USER) {
            throw new ActionFailed(__('netkeep.approvals.too_many_pending'), 429, 'too_many_pending_approvals');
        }

        $token = $requester->currentAccessToken();
        $approval = ApiApprovalRequest::query()->create([
            'uuid' => (string) Str::uuid(),
            'action' => $action,
            'subject_type' => $subject?->getMorphClass(),
            'subject_id' => $subject?->getKey(),
            'payload' => $payload,
            'reason' => $reason !== null ? mb_substr($reason, 0, 500) : null,
            'status' => ApprovalStatus::Pending,
            'requested_by_id' => $requester->id,
            'origin' => (string) $request->attributes->get('netkeep.origin', 'api'),
            'api_token_id' => $token instanceof ApiToken ? $token->getKey() : null,
            'oauth_client_id' => $request->attributes->get('netkeep.oauth_client_id'),
            'ip_address' => $request->ip(),
            'expires_at' => now()->addMinutes(ApiApprovalRequest::LIFETIME_MINUTES),
        ]);
        $this->audit->record('approval.requested', $subject, [
            'approval' => $approval->uuid,
            'action' => $action->value,
        ]);

        return $approval;
    }

    public function approve(ApiApprovalRequest $approval, User $approver): ApiApprovalRequest
    {
        $claimed = DB::transaction(function () use ($approval, $approver): ApiApprovalRequest {
            $locked = ApiApprovalRequest::query()->lockForUpdate()->findOrFail($approval->id);
            $this->assertDecidable($locked, $approver);

            $locked->forceFill([
                'status' => ApprovalStatus::Failed,
                'decided_by_id' => $approver->id,
                'decided_at' => now(),
                'result' => ['message' => __('netkeep.approvals.interrupted')],
            ])->save();

            return $locked;
        });

        $requester = $claimed->requester;
        $this->audit->record('approval.approved', $claimed->subject, [
            'approval' => $claimed->uuid,
            'action' => $claimed->action->value,
            'requested_by' => $requester?->id,
        ]);

        try {
            if (! $requester instanceof User || ! $requester->is_active || ! $requester->role->atLeast($claimed->action->requiredRole())) {
                throw new ActionFailed(__('netkeep.approvals.requester_not_allowed'), 403, 'requester_not_allowed');
            }
            if (! $this->credentialStillValid($claimed)) {
                throw new ActionFailed(__('netkeep.approvals.token_revoked'), 403, 'token_revoked');
            }
            $result = app($claimed->action->handler())->runApproved($claimed, $requester);
            $claimed->forceFill([
                'status' => ApprovalStatus::Executed,
                'executed_at' => now(),
                'result' => $result,
            ])->save();
            $this->audit->record('approval.executed', $claimed->subject, [
                'approval' => $claimed->uuid,
                'action' => $claimed->action->value,
            ]);
        } catch (ActionFailed $failure) {
            $this->markFailed($claimed, $failure->getMessage(), $failure->problemCode);
        } catch (ValidationException $failure) {
            $this->markFailed($claimed, (string) collect($failure->errors())->flatten()->first(), 'validation_failed');
        }

        return $claimed->refresh();
    }

    public function reject(ApiApprovalRequest $approval, User $approver): ApiApprovalRequest
    {
        $rejected = DB::transaction(function () use ($approval, $approver): ApiApprovalRequest {
            $locked = ApiApprovalRequest::query()->lockForUpdate()->findOrFail($approval->id);
            $this->assertDecidable($locked, $approver);
            $locked->forceFill([
                'status' => ApprovalStatus::Rejected,
                'decided_by_id' => $approver->id,
                'decided_at' => now(),
            ])->save();

            return $locked;
        });
        $this->audit->record('approval.rejected', $rejected->subject, [
            'approval' => $rejected->uuid,
            'action' => $rejected->action->value,
        ]);

        return $rejected;
    }

    private function markFailed(ApiApprovalRequest $approval, string $message, string $code): void
    {
        $approval->forceFill([
            'status' => ApprovalStatus::Failed,
            'executed_at' => now(),
            'result' => ['message' => $message, 'code' => $code],
        ])->save();
        $this->audit->record('approval.failed', $approval->subject, [
            'approval' => $approval->uuid,
            'action' => $approval->action->value,
            'code' => $code,
        ]);
    }

    private function assertDecidable(ApiApprovalRequest $approval, User $approver): void
    {
        if ($approval->effectiveStatus() !== ApprovalStatus::Pending) {
            throw new ActionFailed(__('netkeep.approvals.not_pending'), 409, 'approval_not_pending');
        }
        if (! self::canDecide($approval, $approver)) {
            throw new ActionFailed(__('netkeep.api.insufficient_role'), 403, 'insufficient_role');
        }
    }

    /**
     * The approver needs the action's role and at least the requester's role, because the action runs with the requester's power.
     */
    public static function canDecide(ApiApprovalRequest $approval, User $approver): bool
    {
        $requester = $approval->requester;

        return $approver->role->atLeast($approval->action->requiredRole())
            && (! $requester instanceof User || $approver->role->atLeast($requester->role));
    }

    /**
     * The personal token or the OAuth session that created the request must still be usable when it runs.
     */
    private function credentialStillValid(ApiApprovalRequest $approval): bool
    {
        if ($approval->api_token_id !== null) {
            return ApiToken::query()
                ->whereKey($approval->api_token_id)
                ->where('tokenable_id', $approval->requested_by_id)
                ->where('expires_at', '>', now())
                ->exists();
        }
        if ($approval->oauth_client_id === null) {
            return false;
        }
        if (! OAuthClient::query()->whereKey($approval->oauth_client_id)->where('revoked', false)->exists()) {
            return false;
        }
        $tokens = DB::table('oauth_access_tokens')
            ->where('client_id', $approval->oauth_client_id)
            ->where('user_id', $approval->requested_by_id);

        return (clone $tokens)->where('revoked', false)->where('expires_at', '>', now())->exists()
            || DB::table('oauth_refresh_tokens')
                ->whereIn('access_token_id', $tokens->select('id'))
                ->where('revoked', false)
                ->where('expires_at', '>', now())
                ->exists();
    }
}
