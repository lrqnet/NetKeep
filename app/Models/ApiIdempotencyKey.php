<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $scope
 * @property string $key_hash
 * @property string $request_hash
 * @property int $status
 * @property string $body
 * @property Carbon $expires_at
 */
class ApiIdempotencyKey extends Model
{
    protected $fillable = ['scope', 'key_hash', 'request_hash', 'status', 'body', 'expires_at'];

    protected function casts(): array
    {
        return ['expires_at' => 'datetime', 'status' => 'integer'];
    }
}
