<?php

namespace App\Http\Resources\V1;

use App\Models\CredentialProfile;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin CredentialProfile */
class CredentialResource extends JsonResource
{
    /** @return array<string,mixed> */
    public function toArray(Request $request): array
    {
        return $this->resource->only(['id', 'name', 'username', 'notes', 'updated_at']) + [
            'has_password' => filled($this->password),
            'has_enable_secret' => filled($this->enable_secret),
            'has_private_key' => filled($this->private_key),
            'has_private_key_passphrase' => filled($this->private_key_passphrase),
        ];
    }
}
