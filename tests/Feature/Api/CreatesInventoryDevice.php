<?php

namespace Tests\Feature\Api;

use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Models\Device;
use App\Services\DeviceApprovalService;

trait CreatesInventoryDevice
{
    private function approvedDevice(): Device
    {
        $device = Device::query()->create([
            'name' => 'diagnostic-device',
            'ip_address' => '198.51.100.70',
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => false,
            'status' => DeviceStatus::Pending,
            'approval_status' => DeviceApprovalStatus::Pending,
            'approved_resolved_addresses' => ['198.51.100.70'],
            'ssh_host_key' => '198.51.100.70 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFictional',
            'ssh_host_key_fingerprint' => 'SHA256:fictional',
        ]);
        $device->forceFill([
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
            'approval_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device),
        ])->save();

        return $device;
    }
}
