<?php

namespace App\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property int $id
 * @property string|null $checksum
 * @property int|null $size
 * @property CarbonImmutable|null $completed_at
 * @property string $status
 * @property string|null $path
 * @property BackupDestination|null $destination
 */
class BackupArchive extends Model
{
    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'started_at' => 'immutable_datetime',
            'completed_at' => 'immutable_datetime',
        ];
    }

    public function sha256(): ?string
    {
        return preg_match('/\A[0-9a-f]{64}\z/i', (string) $this->checksum) ? $this->checksum : null;
    }

    /** @return BelongsTo<BackupDestination, $this> */
    public function destination(): BelongsTo
    {
        return $this->belongsTo(BackupDestination::class, 'backup_destination_id');
    }
}
