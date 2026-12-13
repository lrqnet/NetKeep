<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ConfigurationReview extends Model
{
    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'outside_window' => 'boolean',
            'acknowledged_at' => 'immutable_datetime',
        ];
    }

    /** @return BelongsTo<ConfigurationWindow, $this> */
    public function window(): BelongsTo
    {
        return $this->belongsTo(ConfigurationWindow::class, 'configuration_window_id');
    }

    /** @return BelongsTo<User, $this> */
    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'acknowledged_by');
    }
}
