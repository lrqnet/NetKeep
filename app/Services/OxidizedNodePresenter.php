<?php

namespace App\Services;

use App\Models\Device;

class OxidizedNodePresenter
{
    /**
     * @return array<string, int|string>
     */
    public function present(Device $device, bool $trackRevision = true): array
    {
        $credentials = $device->credentials;
        $model = $device->customModel?->status === 'published'
            ? $device->customModel->slug
            : $device->oxidized_model;
        $approvedAddress = collect($device->approved_resolved_addresses)
            ->first(fn (string $address): bool => filter_var($address, FILTER_VALIDATE_IP) !== false);

        $removeSecrets = $device->remove_secrets ?? $device->group->remove_secrets ?? false;

        $node = array_filter([
            'name' => $device->uuid,
            'ip' => $approvedAddress ?: $device->ip_address ?: $device->hostname,
            'model' => $model,
            'group' => $device->device_group_id ? 'group-'.$device->device_group_id : 'default',
            'username' => $device->username_override ?: $credentials?->username,
            'password' => $device->password_override ?: $credentials?->password,
            'enable' => $device->enable_secret_override ?: $credentials?->enable_secret,
            'input' => $device->transport,
            'ssh_port' => $device->port,
            'telnet_port' => $device->port,
            'timeout' => $device->timeout,
            'remove_secret' => $removeSecrets ? 'true' : 'false',
            'ssh_keys' => filled($credentials?->private_key)
                ? '/home/oxidized/.config/oxidized/.ssh/profile-'.$credentials->id
                : null,
        ], static fn (mixed $value): bool => $value !== null && $value !== '');

        if ($trackRevision) {
            // Bind pending work to the approved endpoint and actual credentials, including keys replaced in place.
            $node['netkeep_revision'] = hash_hmac('sha256', json_encode([
                'scope' => 'netkeep:oxidized:node:v1',
                'node' => $node,
                'approved_at' => $device->getAttribute('approved_at'),
                'approval' => $device->approval_fingerprint,
                'host_key' => $device->ssh_host_key_fingerprint,
                'credential_key' => $credentials?->private_key,
                'model_published_at' => $device->customModel?->getAttribute('published_at'),
                'model_source' => $device->customModel?->getAttribute('ruby_source'),
            ], JSON_THROW_ON_ERROR), app('encrypter')->getKey());
        }

        return $node;
    }
}
