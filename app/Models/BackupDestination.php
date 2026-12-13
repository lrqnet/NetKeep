<?php

namespace App\Models;

use App\Enums\BackupDestinationRunStatus;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasOne;

/**
 * @property int $id
 * @property string $type
 * @property string $name
 * @property int $minimum_copies
 * @property BackupArchive|null $latestSuccessfulArchive
 * @property bool $enabled
 * @property bool $is_system
 * @property array<string, mixed> $config
 * @property BackupDestinationRunStatus|null $last_run_status
 * @property CarbonImmutable|null $last_run_at
 * @property BackupArchive|null $latestArchive
 */
class BackupDestination extends Model
{
    protected $guarded = [];

    protected $hidden = ['config'];

    protected function casts(): array
    {
        return [
            'config' => 'encrypted:array',
            'enabled' => 'boolean',
            'minimum_copies' => 'integer',
            'is_system' => 'boolean',
            'last_run_status' => BackupDestinationRunStatus::class,
            'last_run_at' => 'immutable_datetime',
        ];
    }

    /** @return HasOne<BackupArchive, $this> */
    public function latestArchive(): HasOne
    {
        return $this->hasOne(BackupArchive::class)->latestOfMany();
    }

    /** @return HasOne<BackupArchive, $this> */
    public function latestSuccessfulArchive(): HasOne
    {
        return $this->hasOne(BackupArchive::class)->ofMany(
            ['completed_at' => 'max', 'id' => 'max'],
            static fn (Builder $query) => $query->where('status', 'completed')->whereNotNull('completed_at'),
        );
    }

    public function markRunStatus(BackupDestinationRunStatus $status): void
    {
        $this->update([
            'last_run_status' => $status,
            'last_run_at' => now(),
        ]);
    }
}
