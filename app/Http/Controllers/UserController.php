<?php

namespace App\Http\Controllers;

use App\Actions\Admin\InviteUser;
use App\Actions\Admin\ResendInvitation;
use App\Actions\Admin\UpdateUser;
use App\Enums\UserRole;
use App\Exceptions\ActionFailed;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\DangerousFeatureService;
use App\Services\MailDelivery;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Inertia\Inertia;
use Inertia\Response;

class UserController extends Controller
{
    public function index(Request $request, MailDelivery $mail): Response
    {
        $search = mb_substr(trim((string) $request->query('search', '')), 0, 120);

        return Inertia::render('users/index', [
            'users' => User::query()->when($search !== '', fn ($query) => $query->where(function ($query) use ($search): void {
                $term = '%'.mb_strtolower($search).'%';
                $query->whereRaw('LOWER(name) LIKE ?', [$term])->orWhereRaw('LOWER(email) LIKE ?', [$term]);
            }))->orderBy('name')->paginate(25, [
                'id', 'name', 'email', 'role', 'locale', 'is_active', 'last_login_at', 'created_at',
            ])->withQueryString(),
            'filters' => ['search' => $search],
            'roles' => collect(UserRole::cases())->map(fn (UserRole $role): array => ['value' => $role->value]),
            'mailAvailable' => $mail->available(),
            'mailTransport' => $mail->available() ? config('mail.default') : null,
        ]);
    }

    public function store(Request $request, InviteUser $action): RedirectResponse
    {
        $status = $action->handle($request);

        return back()->with(
            $status === Password::RESET_LINK_SENT ? 'success' : 'warning',
            $status === Password::RESET_LINK_SENT
                ? __('netkeep.users.invite_sent')
                : __('netkeep.users.invite_manual'),
        );
    }

    public function resendInvitation(Request $request, User $user, ResendInvitation $action): RedirectResponse
    {
        try {
            $status = $action->handle($request, $user);
        } catch (ActionFailed $failure) {
            return back()->with('warning', $failure->getMessage());
        }

        return $status === Password::RESET_LINK_SENT
                    ? back()->with('success', __('netkeep.users.invite_sent'))
                    : back()->with('warning', __('netkeep.users.resend_failed'));
    }

    public function update(Request $request, User $user, UpdateUser $action): RedirectResponse
    {
        $action->handle($request, $user);

        return back()->with('success', __('netkeep.users.updated'));
    }

    public function transferOwnership(
        Request $request,
        User $user,
        AuditLogger $audit,
        DangerousFeatureService $dangerous,
    ): RedirectResponse {
        abort_unless($request->user()->role === UserRole::Owner, 403);
        abort_if($request->user()->is($user), 422, __('netkeep.users.already_owner'));
        abort_unless($user->is_active, 422, __('netkeep.users.owner_must_be_active'));

        $oldOwner = $request->user();
        DB::transaction(function () use ($oldOwner, $user): void {
            $locked = User::query()->whereKey([$oldOwner->id, $user->id])->lockForUpdate()->get()->keyBy('id');
            $locked->get($oldOwner->id)->update(['role' => UserRole::Administrator]);
            $locked->get($user->id)->update(['role' => UserRole::Owner]);
        });
        $dangerous->disableAll();
        $audit->record('ownership.transferred', $user, ['previous_owner_id' => $oldOwner->id]);

        return back()->with('success', __('netkeep.users.ownership_transferred'));
    }
}
