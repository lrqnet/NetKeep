<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\SupportedLocale;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\MailDelivery;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class InviteUser implements ApprovableAction
{
    public function __construct(private readonly AuditLogger $audit, private readonly MailDelivery $mail) {}

    public function handle(Request $request): string
    {
        $data = $this->validate($request);
        $user = User::query()->create($data + [
            'password' => Str::password(40),
            'email_verified_at' => now(),
        ]);
        try {
            $status = Password::sendResetLink(['email' => $user->email]);
        } catch (\Throwable) {
            $status = 'delivery_failed';
        }
        $this->audit->record('user.invited', $user, ['role' => $user->role->value, 'mail_status' => $status]);

        return $status;
    }

    /** @return array<string, mixed> */
    public function validate(Request $request): array
    {
        $request->merge(['email' => Str::lower(trim((string) $request->input('email')))]);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'not_regex:/\s/u', 'max:255', 'unique:users,email'],
            'role' => ['required', Rule::enum(UserRole::class), 'not_in:owner'],
            'locale' => ['required', Rule::in(SupportedLocale::values())],
        ]);
        if (! $this->mail->available()) {
            throw ValidationException::withMessages(['email' => __('netkeep.users.mail_unavailable')]);
        }

        return $data;
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $request = ApprovalInput::request($approval, $requester);
        try {
            $status = $this->handle($request);
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return ['sent' => $status === Password::RESET_LINK_SENT];
    }
}
