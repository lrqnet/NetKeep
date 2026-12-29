<?php

namespace App\Http\Resources\V1;

use App\Models\InventorySource;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin InventorySource */
class InventorySourceResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        return [
            ...$this->resource->only(['id', 'type', 'name', 'enabled', 'sync_interval', 'last_synced_at']),
            'base_url' => preg_split('/[?#]/', $this->base_url, 2)[0] ?? null,
            'has_token' => filled($this->token),
            'sync_failed' => $this->last_error !== null,
            ...array_intersect_key($this->settings ?? [], array_flip(['filter_site', 'filter_tag', 'link_duplicates', 'grace_period'])),
        ];
    }
}
