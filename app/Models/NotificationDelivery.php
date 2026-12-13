<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property string $event
 * @property string $status
 * @property string|null $reason
 * @property int $attempts
 */
class NotificationDelivery extends Model
{
    protected $guarded = [];
}
