<?php

namespace App\Models;

use App\Services\CanonicalUrlService;
use Illuminate\Database\Eloquent\Model;

/**
 * @property list<string>|null $api_addresses
 * @property int $id
 * @property string $name
 * @property string $locale
 * @property string $timezone
 * @property string|null $domain
 * @property string|null $logo_path
 * @property array<string, mixed>|null $settings
 */
class Organization extends Model
{
    protected $guarded = [];

    protected static function booted(): void
    {
        // The canonical URL is cached for the current request or job.
        static::saved(fn () => app(CanonicalUrlService::class)->forget());
        static::deleted(fn () => app(CanonicalUrlService::class)->forget());
    }

    protected function casts(): array
    {
        return [
            'settings' => 'array',
            'api_addresses' => 'array',
            'setup_completed_at' => 'immutable_datetime',
        ];
    }
}
