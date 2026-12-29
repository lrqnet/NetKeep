<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Jobs\RunFullBackup;
use App\Models\ApiApprovalRequest;
use App\Models\BackupDestination;
use App\Models\User;
use App\Services\AuditLogger;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class QueueBackup implements ApprovableAction
{
    public function __construct(private readonly AuditLogger $audit) {}

    public function handle(BackupDestination $destination): void
    {
        $this->validate($destination);
        RunFullBackup::enqueue($destination);
        $this->audit->record('backup.queued', $destination);
    }

    public function validate(BackupDestination $destination): void
    {
        abort_if($destination->is_system, 404);
        abort_unless(in_array($destination->type, ['s3', 'local', 'google_drive'], true) && $destination->enabled, 422);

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
