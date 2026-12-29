<?php

namespace App\Actions\Devices;

use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\Device;
use App\Services\DeviceApprovalService;

/**
 * Binds a device request to the connection settings shown to the approver, so a later edit cannot redirect it.
 */
final class DeviceApprovalSnapshot
{
    /** @return array{device_fingerprint: string, input: array<string, scalar|null>} */
    public static function capture(Device $device): array
    {
        return [
            'device_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device),
            'input' => [
                'hostname' => $device->hostname,
                'ip_address' => $device->ip_address,
                'port' => $device->port,
                'transport' => $device->transport,
                'oxidized_model' => $device->oxidized_model,
                'credential_profile' => $device->credentials?->name,
                'username_override' => $device->username_override,
            ],
        ];
    }

    public static function device(ApiApprovalRequest $approval): Device
    {
        $device = $approval->subject;
        if (! $device instanceof Device) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'not_found');
        }
        $expected = $approval->payload['device_fingerprint'] ?? null;
        if (! is_string($expected) || ! hash_equals($expected, app(DeviceApprovalService::class)->fingerprint($device))) {
            throw new ActionFailed(__('netkeep.api.precondition_failed'), 412, 'precondition_failed');
        }

        return $device;
    }
}
