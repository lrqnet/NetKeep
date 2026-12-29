<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Enums\ApprovalAction;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class UserController extends Controller
{
    use RequestsApproval;

    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\UserResource::collection(Models\User::query()
            ->withCount('passkeys')
            ->orderBy('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }

    public function show(Models\User $user): JsonResponse
    {
        $user->loadCount('passkeys');

        return (new V1\UserResource($user))->response()->header('ETag', ETag::for($user));
    }

    public function store(Request $request, Admin\InviteUser $action): JsonResponse
    {
        return $this->requestApproval($request, ApprovalAction::UserInvite, null, ['input' => $action->validate($request)]);
    }

    public function update(Request $request, Models\User $user, Admin\UpdateUser $action): JsonResponse
    {
        ETag::assertCurrent($request, $user);
        $request->mergeIfMissing([...$user->only(['name', 'email', 'locale', 'is_active']), 'role' => $user->role->value]);

        return $this->requestApproval($request, ApprovalAction::UserUpdate, $user, Admin\ApprovalInput::snapshot($user, $action->validate($request, $user)));
    }

    public function resend(Request $request, Models\User $user, Admin\ResendInvitation $action): JsonResponse
    {
        $action->validate($request, $user);

        return $this->requestApproval($request, ApprovalAction::UserResendInvitation, $user, Admin\ApprovalInput::snapshot($user));
    }
}
