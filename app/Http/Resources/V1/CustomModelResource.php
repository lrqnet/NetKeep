<?php

namespace App\Http\Resources\V1;

use App\Models\CustomModel;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin CustomModel */
class CustomModelResource extends JsonResource
{
    /** @return array<string,mixed> */
    public function toArray(Request $request): array
    {
        return $this->resource->only(['id', 'name', 'slug', 'source', 'base_model', 'definition', 'version', 'status', 'published_at', 'last_test_status', 'last_tested_at', 'updated_at']);
    }
}
