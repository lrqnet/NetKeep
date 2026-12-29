<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\BackupDestination;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\GitMirrorService;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class MirrorGit implements ApprovableAction
{
    public function __construct(private readonly GitMirrorService $mirror, private readonly AuditLogger $audit) {}

    public function handle(BackupDestination $destination): void
    {
        $this->validate($destination);
        try {
            $this->mirror->mirror($destination);
            $this->audit->record('backup.git_mirrored', $destination);
        } catch (\Throwable) {
            $this->audit->record('backup.git_failed', $destination);

            throw new ActionFailed(__('netkeep.data_protection.mirror_failed'), 422, 'action_failed', true);
        }
    }

    public function validate(BackupDestination $destination): void
    {
        abort_unless($destination->type === 'git' && $destination->enabled, 422);

    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        $destination = ApprovalInput::subject($approval, BackupDestination::class);
        try {
            $this->handle($destination);
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return [];
    }
}
