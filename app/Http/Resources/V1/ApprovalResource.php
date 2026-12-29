<?php

namespace App\Http\Resources\V1;

use App\Models\ApiApprovalRequest;
use App\Support\Api\ApprovalChanges;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin ApiApprovalRequest
 */
class ApprovalResource extends JsonResource
{
    /** @return array<string, mixed> */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->uuid,
            'action' => $this->action->value,
            'status' => $this->effectiveStatus()->value,
            'subject' => $this->subject_type !== null ? ['type' => $this->subject_type, 'id' => $this->subject_id] : null,
            'reason' => $this->reason,
            'changes' => ApprovalChanges::for($this->resource),
            'origin' => $this->origin,
            'requested_by' => $this->requested_by_id,
            'decided_by' => $this->decided_by_id,
            'requested_at' => $this->created_at->toIso8601String(),
            'expires_at' => $this->expires_at->toIso8601String(),
            'decided_at' => $this->decided_at?->toIso8601String(),
            'executed_at' => $this->executed_at?->toIso8601String(),
            'result' => $this->result,
        ];
    }
}
