<?php

namespace App\Http\Resources\V1;

use App\Models\UpdateOperation;
use App\Services\UpdateOperationPresenter;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin UpdateOperation */
class UpdateOperationResource extends JsonResource
{
    /** @return array<string,mixed> */
    public function toArray(Request $request): array
    {
        return app(UpdateOperationPresenter::class)->payload($this->resource);
    }
}
