<?php

namespace App\Http\Resources\V1;

use App\Models\AuditEvent;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin AuditEvent */
class AuditEventResource extends JsonResource
{
    /** @return array<string,mixed> */
    public function toArray(Request $request): array
    {
        return $this->resource->only(['id', 'action', 'user_id', 'subject_type', 'subject_id', 'origin', 'api_token_id', 'oauth_client_id', 'ip_address', 'created_at']);
    }
}
