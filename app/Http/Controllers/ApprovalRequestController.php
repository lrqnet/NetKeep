<?php

namespace App\Http\Controllers;

use App\Enums\ApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\ApiToken;
use App\Models\Device;
use App\Models\OAuthClient;
use App\Models\User;
use App\Services\ApprovalService;
use App\Support\Api\ApprovalChanges;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class ApprovalRequestController extends Controller
{
    public function index(Request $request): Response
    {
        /** @var User $user */
        $user = $request->user();
        $pending = ApiApprovalRequest::query()
            ->where('status', ApprovalStatus::Pending)
            ->where('expires_at', '>', now())
            ->with(['requester:id,name,email,role', 'subject'])
            ->orderBy('id')
            ->get();
        $recent = ApiApprovalRequest::query()
            ->where(fn ($query) => $query->where('status', '!=', ApprovalStatus::Pending)->orWhere('expires_at', '<=', now()))
            ->with(['requester:id,name,email,role', 'decider:id,name', 'subject'])
            ->latest('id')
            ->limit(50)
            ->get();
        $tokens = ApiToken::query()
            ->whereIn('id', $pending->concat($recent)->pluck('api_token_id')->filter()->unique())
            ->pluck('name', 'id');
        $clients = OAuthClient::query()
            ->whereIn('id', $pending->concat($recent)->pluck('oauth_client_id')->filter()->unique())
            ->pluck('name', 'id');

        $present = fn (ApiApprovalRequest $approval): array => [
            'id' => $approval->uuid,
            'action' => $approval->action->value,
            'status' => $approval->effectiveStatus()->value,
            'subject' => $this->subjectLabel($approval),
            'reason' => $approval->reason,
            'origin' => $approval->origin,
            'tokenName' => $approval->api_token_id !== null ? ($tokens[$approval->api_token_id] ?? null) : null,
            'oauthClient' => $approval->oauth_client_id !== null ? ($clients[$approval->oauth_client_id] ?? $approval->oauth_client_id) : null,
            'changes' => ApprovalChanges::for($approval),
            'ipAddress' => $approval->ip_address,
            'requester' => $approval->requester ? ['name' => $approval->requester->name, 'email' => $approval->requester->email] : null,
            'decidedBy' => $approval->decider?->name,
            'requestedAt' => $approval->created_at->toIso8601String(),
            'expiresAt' => $approval->expires_at->toIso8601String(),
            'decidedAt' => $approval->decided_at?->toIso8601String(),
            'result' => $approval->result,
            'canDecide' => ApprovalService::canDecide($approval, $user),
        ];

        return Inertia::render('approvals/index', [
            'pending' => $pending->map($present)->values(),
            'recent' => $recent->map($present)->values(),
        ]);
    }

    public function approve(Request $request, ApiApprovalRequest $approval, ApprovalService $approvals): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        try {
            $decided = $approvals->approve($approval, $user);
        } catch (ActionFailed $failure) {
            return back()->with('error', $failure->getMessage());
        }

        return $decided->status === ApprovalStatus::Executed
            ? back()->with('success', __('netkeep.approvals.approved'))
            : back()->with('error', (string) ($decided->result['message'] ?? __('netkeep.approvals.interrupted')));
    }

    public function reject(Request $request, ApiApprovalRequest $approval, ApprovalService $approvals): RedirectResponse
    {
        /** @var User $user */
        $user = $request->user();
        try {
            $approvals->reject($approval, $user);
        } catch (ActionFailed $failure) {
            return back()->with('error', $failure->getMessage());
        }

        return back()->with('success', __('netkeep.approvals.rejected'));
    }

    /** @return array{type: string|null, id: int|null, name: string|null} */
    private function subjectLabel(ApiApprovalRequest $approval): array
    {
        $subject = $approval->subject;

        return [
            'type' => $approval->subject_type,
            'id' => $approval->subject_id,
            'name' => match (true) {
                $subject instanceof Device => $subject->name,
                $subject !== null && is_string($subject->getAttribute('name')) => $subject->getAttribute('name'),
                default => null,
            },
        ];
    }
}
