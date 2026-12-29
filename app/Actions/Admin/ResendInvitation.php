<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\UserRole;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\MailDelivery;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Password;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class ResendInvitation implements ApprovableAction
{
    public function __construct(private readonly AuditLogger $audit, private readonly MailDelivery $mail) {}

    public function handle(Request $request, User $user): string
    {
        $this->validate($request, $user);
        try {
            $status = Password::sendResetLink(['email' => $user->email]);
        } catch (\Throwable) {
            $status = 'delivery_failed';
        }
        $this->audit->record('user.invitation_retried', $user, ['mail_status' => $status]);

        return $status;
    }

    public function validate(Request $request, User $user): void
    {
        abort_if($user->role === UserRole::Owner || $request->user()->is($user), 403);
        abort_unless($user->is_active && $user->last_login_at === null, 422);
        if (! $this->mail->available()) {
            throw new ActionFailed(__('netkeep.users.mail_unavailable'), 422, 'mail_unavailable', true);
        }

    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $user = ApprovalInput::subject($approval, User::class);
        $request = ApprovalInput::request($approval, $requester);
        try {
            $status = $this->handle($request, $user);
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return ['sent' => $status === Password::RESET_LINK_SENT];
    }
}
