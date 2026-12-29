<?php

namespace App\Enums;

use App\Actions\Approvals\ApprovableAction;
use App\Actions\Devices\ApproveDevice;
use App\Actions\Devices\ForceCollection;
use App\Actions\Devices\RevokeDeviceApproval;

/**
 * Sensitive operations that API and MCP clients may only request. A person approves them in the panel.
 */
enum ApprovalAction: string
{
    case DeviceApprove = 'device.approve';
    case DeviceRevokeApproval = 'device.revoke_approval';
    case DeviceForceCollect = 'device.force_collect';

    public function requiredRole(): UserRole
    {
        return match ($this) {
            self::DeviceApprove, self::DeviceRevokeApproval, self::DeviceForceCollect => UserRole::Administrator,
        };
    }

    /** @return class-string<ApprovableAction> */
    public function handler(): string
    {
        return match ($this) {
            self::DeviceApprove => ApproveDevice::class,
            self::DeviceRevokeApproval => RevokeDeviceApproval::class,
            self::DeviceForceCollect => ForceCollection::class,
        };
    }
}
