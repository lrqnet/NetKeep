<?php

namespace App\Http\Resources\V1;

use App\Models\Device;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin Device
 */
class DeviceResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        $user = $request->user();
        $canManage = $user instanceof User && $user->role->canManageInventory();

        return [
            'id' => $this->id,
            'uuid' => $this->uuid,
            'name' => $this->name,
            ...($canManage ? [
                'hostname' => $this->hostname,
                'ip_address' => $this->ip_address,
                'port' => $this->port,
                'transport' => $this->transport,
                'username_override' => $this->username_override,
                'has_password_override' => filled($this->password_override),
                'has_enable_secret_override' => filled($this->enable_secret_override),
                'credential_profile_id' => $this->credential_profile_id,
            ] : []),
            'manufacturer' => $this->manufacturer,
            'hardware_model' => $this->hardware_model,
            'oxidized_model' => $this->oxidized_model,
            'site' => $this->whenLoaded('site', fn () => $this->site ? ['id' => $this->site->id, 'name' => $this->site->name] : null),
            'group' => $this->whenLoaded('group', fn () => $this->group ? ['id' => $this->group->id, 'name' => $this->group->name] : null),
            'tags' => $this->whenLoaded('tags', fn () => $this->tags->pluck('name')->values()),
            'backup_interval' => $this->backup_interval,
            'timeout' => $this->timeout,
            'enabled' => $this->enabled,
            'remove_secrets' => $this->remove_secrets,
            'status' => $this->status->value,
            'approval_status' => $this->approval_status->value,
            'ssh_host_key_fingerprint' => $this->ssh_host_key_fingerprint,
            'last_backup_at' => $this->last_backup_at?->toIso8601String(),
            'last_success_at' => $this->last_success_at?->toIso8601String(),
            'next_collection_at' => $this->next_collection_at?->toIso8601String(),
            'manual_cooldown_until' => $this->manual_cooldown_until?->toIso8601String(),
            'consecutive_failures' => $this->consecutive_failures,
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
