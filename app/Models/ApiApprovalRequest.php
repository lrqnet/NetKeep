<?php

namespace App\Models;

use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphTo;
use Illuminate\Support\Carbon;

/**
 * @property int $id
 * @property string $uuid
 * @property ApprovalAction $action
 * @property string|null $subject_type
 * @property int|null $subject_id
 * @property array<string, mixed> $payload
 * @property string|null $reason
 * @property ApprovalStatus $status
 * @property int $requested_by_id
 * @property string $origin
 * @property int|null $api_token_id
 * @property string|null $oauth_client_id
 * @property string|null $ip_address
 * @property int|null $decided_by_id
 * @property Carbon|null $decided_at
 * @property Carbon|null $executed_at
 * @property array<string, mixed>|null $result
 * @property Carbon $expires_at
 * @property Carbon $created_at
 */
class ApiApprovalRequest extends Model
{
    public const LIFETIME_MINUTES = 60;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'action' => ApprovalAction::class,
            'status' => ApprovalStatus::class,
            'payload' => 'encrypted:array',
            'result' => 'array',
            'decided_at' => 'datetime',
            'executed_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    /** @return MorphTo<Model, $this> */
    public function subject(): MorphTo
    {
        return $this->morphTo();
    }

    /** @return BelongsTo<User, $this> */
    public function requester(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requested_by_id');
    }

    /** @return BelongsTo<User, $this> */
    public function decider(): BelongsTo
    {
        return $this->belongsTo(User::class, 'decided_by_id');
    }

    public function effectiveStatus(): ApprovalStatus
    {
        return $this->status === ApprovalStatus::Pending && $this->expires_at->isPast()
            ? ApprovalStatus::Expired
            : $this->status;
    }
}
