<?php

namespace App\Enums;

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
    case DeviceApprove = 'device.approve';
    case DeviceRevokeApproval = 'device.revoke_approval';
    case DeviceForceCollect = 'device.force_collect';

    public function requiredRole(): UserRole
    {
        return match ($this) {
            self::ModelPublish, self::ModelTest, self::DeviceDiagnostics, self::CollectionRunTraceExport, self::DeviceApprove, self::DeviceRevokeApproval, self::DeviceForceCollect => UserRole::Administrator,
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
            self::DeviceApprove => ApproveDevice::class,
            self::DeviceRevokeApproval => RevokeDeviceApproval::class,
            self::DeviceForceCollect => ForceCollection::class,
        };
    }
}
