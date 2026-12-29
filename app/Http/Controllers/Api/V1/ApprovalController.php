<?php

namespace App\Http\Controllers\Api\V1;

use App\Enums\ApprovalStatus;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1\ApprovalResource;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Validation\Rule;

class ApprovalController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $filters = $request->validate([
            'status' => ['nullable', Rule::enum(ApprovalStatus::class)],
            'limit' => ['nullable', 'integer', 'between:1,100'],
        ]);
        /** @var User $user */
        $user = $request->user();
        $approvals = ApiApprovalRequest::query()
            ->when(! $user->role->canManageSystem(), fn ($query) => $query->where('requested_by_id', $user->id))
            ->when($filters['status'] ?? null, function ($query, string $status): void {
                match (ApprovalStatus::from($status)) {
                    ApprovalStatus::Pending => $query->where('status', ApprovalStatus::Pending)->where('expires_at', '>', now()),
                    ApprovalStatus::Expired => $query->where(fn ($inner) => $inner->where('status', ApprovalStatus::Expired)
                        ->orWhere(fn ($pending) => $pending->where('status', ApprovalStatus::Pending)->where('expires_at', '<=', now()))),
                    default => $query->where('status', $status),
                };
            })
            ->orderByDesc('id')
            ->cursorPaginate((int) ($filters['limit'] ?? 25))
            ->withQueryString();

        return ApprovalResource::collection($approvals);
    }

    public function show(Request $request, ApiApprovalRequest $approval): ApprovalResource
    {
        /** @var User $user */
        $user = $request->user();
        abort_unless($user->role->canManageSystem() || $approval->requested_by_id === $user->id, 404);

        return new ApprovalResource($approval);
    }
}
