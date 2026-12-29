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
use App\Actions\Inventory\ExportTrace;
use App\Actions\Inventory\PublishCustomModel;
use App\Actions\Inventory\QueueModelTest;
use App\Actions\Inventory\RequestDiagnostic;

/**
 * Sensitive operations that API and MCP clients may only request. A person approves them in the panel.
 */
enum ApprovalAction: string
{
    case ModelPublish = 'model.publish';
    case ModelTest = 'model.test';
    case DeviceDiagnostics = 'device.diagnostics';
    case CollectionRunTraceExport = 'collection_run.trace_export';
    case DataProtectionDestinationSave = 'data_protection.destination_save';
    case DataProtectionBackupRun = 'data_protection.backup_run';
    case DataProtectionMirrorRun = 'data_protection.mirror_run';
    case UserInvite = 'user.invite';
    case UserUpdate = 'user.update';
    case UserResendInvitation = 'user.resend_invitation';
    case SystemUpdate = 'system.update';
    case DeviceApprove = 'device.approve';
    case DeviceRevokeApproval = 'device.revoke_approval';
    case DeviceForceCollect = 'device.force_collect';

    public function requiredRole(): UserRole
    {
        return match ($this) {
            self::ModelPublish, self::ModelTest, self::DeviceDiagnostics, self::CollectionRunTraceExport, self::DeviceApprove, self::DeviceRevokeApproval, self::DeviceForceCollect, self::DataProtectionDestinationSave, self::DataProtectionBackupRun, self::DataProtectionMirrorRun, self::UserInvite, self::UserUpdate, self::UserResendInvitation, self::SystemUpdate => UserRole::Administrator,
        };
    }

    /** @return class-string<ApprovableAction> */
    public function handler(): string
    {
        return match ($this) {
            self::ModelPublish => PublishCustomModel::class,
            self::ModelTest => QueueModelTest::class,
            self::DeviceDiagnostics => RequestDiagnostic::class,
            self::CollectionRunTraceExport => ExportTrace::class,
            self::DataProtectionDestinationSave => SaveDestination::class,
            self::DataProtectionBackupRun => QueueBackup::class,
            self::DataProtectionMirrorRun => MirrorGit::class,
            self::UserInvite => InviteUser::class,
            self::UserUpdate => UpdateUser::class,
            self::UserResendInvitation => ResendInvitation::class,
            self::SystemUpdate => UpdateSystem::class,
            self::DeviceApprove => ApproveDevice::class,
            self::DeviceRevokeApproval => RevokeDeviceApproval::class,
            self::DeviceForceCollect => ForceCollection::class,
        };
    }
}
