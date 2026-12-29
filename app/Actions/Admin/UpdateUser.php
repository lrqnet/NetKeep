<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\SupportedLocale;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use App\Notifications\AccountEmailChanged;
use App\Services\AuditLogger;
use App\Services\SessionRevoker;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class UpdateUser implements ApprovableAction
{
    public function __construct(private readonly AuditLogger $audit, private readonly SessionRevoker $sessions) {}

    public function handle(Request $request, User $user): void
    {
        $data = $this->validate($request, $user);
        $actor = $request->user();
        $oldEmail = $user->email;
        $user->update($data);
        $emailChanged = ! hash_equals($oldEmail, $user->email);
        if (! $user->is_active) {
            $this->sessions->all($user);
        } elseif ($emailChanged) {
            // A new address can receive password resets, so existing sessions must sign in again.
            $request->hasSession() && $actor->is($user)
                ? $this->sessions->except($user, $request->session()->getId())
                : $this->sessions->all($user);
        }
        $this->audit->record('user.updated', $user, [
            'role' => $user->role->value,
            'is_active' => $user->is_active,
            'email_changed' => $emailChanged,
        ]);
        if ($emailChanged) {
            foreach (array_unique([$oldEmail, $user->email]) as $address) {
                try {
                    Notification::route('mail', $address)
                        ->notify((new AccountEmailChanged($oldEmail, $user->email))->locale($user->preferredLocale()));
                } catch (\Throwable) {
                    continue;
                }
            }
        }
    }

    /** @return array<string, mixed> */
    public function validate(Request $request, User $user): array
    {
        $request->merge(['email' => Str::lower(trim((string) $request->input('email', $user->email)))]);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'not_regex:/\s/u', 'max:255', Rule::unique('users', 'email')->ignore($user->id)],
            'role' => ['required', Rule::enum(UserRole::class)],
            'locale' => ['required', Rule::in(SupportedLocale::values())],
            'is_active' => ['required', 'boolean'],
        ]);

        $actor = $request->user();
        abort_if($actor->role === UserRole::Administrator && $user->role === UserRole::Owner, 403);
        abort_if($user->role === UserRole::Owner && $data['role'] !== UserRole::Owner->value, 422, __('netkeep.users.transfer_separately'));
        abort_if($request->user()->is($user) && ! $data['is_active'], 422, __('netkeep.users.cannot_disable_self'));
        abort_if($user->role === UserRole::Owner && ! $data['is_active'], 422, __('netkeep.users.use_transfer'));
        abort_if($data['role'] === UserRole::Owner->value && $user->role !== UserRole::Owner, 422, __('netkeep.users.use_transfer'));

        return $data;
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $user = ApprovalInput::subject($approval, User::class);
        $request = ApprovalInput::request($approval, $requester);
        try {
            $this->handle($request, $user);
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return [];
    }
}
