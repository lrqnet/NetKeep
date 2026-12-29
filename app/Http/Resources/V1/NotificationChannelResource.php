<?php

namespace App\Http\Resources\V1;

use App\Models\NotificationChannel;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin NotificationChannel */
class NotificationChannelResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        $config = $this->config;

        return [
            ...$this->resource->only(['id', 'name', 'type', 'enabled', 'events', 'last_tested_at']),
            'last_test_succeeded' => $this->last_tested_at === null ? null : blank($this->last_error),
            'has_secret' => filled($config['secret'] ?? null),
            'has_password' => filled($config['password'] ?? null),
            'has_api_key' => filled($config['api_key'] ?? null),
            'has_bot_token' => filled($config['bot_token'] ?? null),
            'has_url' => filled($config['url'] ?? null),
        ];
    }
}
