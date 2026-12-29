<?php

namespace App\Enums;

use App\Actions\Admin\InviteUser;
use App\Actions\Admin\MirrorGit;
use App\Actions\Admin\QueueBackup;
use App\Actions\Admin\ResendInvitation;
use App\Actions\Admin\SaveDestination;
use App\Actions\Admin\UpdateSystem;
use App\Actions\Admin\UpdateUser;
use App\Actions\Approvals\ApprovableAction;
use App\Actions\Devices\ApproveDevice;
use App\Actions\Devices\ForceCollection;
use App\Actions\Devices\RevokeDeviceApproval;

/**
 * Sensitive operations that API and MCP clients may only request. A person approves them in the panel.
 */
enum ApprovalAction: string
{
    case SaveDestination = 'data_protection.destination_save';
    case QueueBackup = 'data_protection.backup_run';
    case MirrorGit = 'data_protection.mirror_run';
    case InviteUser = 'user.invite';
    case UpdateUser = 'user.update';
    case ResendInvitation = 'user.resend_invitation';
    case UpdateSystem = 'system.update';
    case DeviceApprove = 'device.approve';
    case DeviceRevokeApproval = 'device.revoke_approval';
    case DeviceForceCollect = 'device.force_collect';

    public function requiredRole(): UserRole
    {
        return match ($this) {
            self::SaveDestination, self::QueueBackup, self::MirrorGit, self::InviteUser, self::UpdateUser, self::ResendInvitation, self::UpdateSystem, self::DeviceApprove, self::DeviceRevokeApproval, self::DeviceForceCollect => UserRole::Administrator,
        };
    }

    /** @return class-string<ApprovableAction> */
    public function handler(): string
    {
        return match ($this) {
            self::SaveDestination => SaveDestination::class,
            self::QueueBackup => QueueBackup::class,
            self::MirrorGit => MirrorGit::class,
            self::InviteUser => InviteUser::class,
            self::UpdateUser => UpdateUser::class,
            self::ResendInvitation => ResendInvitation::class,
            self::UpdateSystem => UpdateSystem::class,
            self::DeviceApprove => ApproveDevice::class,
            self::DeviceRevokeApproval => RevokeDeviceApproval::class,
            self::DeviceForceCollect => ForceCollection::class,
        };
    }
}
