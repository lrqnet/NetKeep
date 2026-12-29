<?php

namespace App\Http\Resources\V1;

use App\Actions\Admin\DestinationSummary;
use App\Models\BackupDestination;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin BackupDestination */
class BackupDestinationResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        $config = $this->config;

        return [
            ...DestinationSummary::for($this->resource),
            'has_password' => filled($config['password'] ?? null),
            'has_recipient' => filled($config['recipient'] ?? null),
            'has_key' => filled($config['key'] ?? null),
            'has_secret' => filled($config['secret'] ?? null),
            'has_token' => filled($config['token'] ?? null),
            'has_private_key' => filled($config['private_key'] ?? null),
            'has_client_secret' => filled($config['client_secret'] ?? null),
            'has_refresh_token' => filled($config['refresh_token'] ?? null),
        ];
    }
}
