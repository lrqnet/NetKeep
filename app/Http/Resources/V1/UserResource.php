<?php

namespace App\Http\Resources\V1;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin User */
class UserResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        return [
            ...$this->resource->only(['id', 'name', 'email', 'locale', 'role', 'is_active', 'last_login_at', 'created_at']),
            'two_factor_enabled' => $this->hasEnabledTwoFactorAuthentication(),
            'passkeys_count' => $this->whenCounted('passkeys'),
        ];
    }
}
