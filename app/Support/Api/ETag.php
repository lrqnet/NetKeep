<?php

namespace App\Support\Api;

use App\Exceptions\ActionFailed;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;

final class ETag
{
    public static function for(Model $model): string
    {
        $updatedAt = $model->getAttribute('updated_at');
        $stamp = $updatedAt instanceof \DateTimeInterface ? $updatedAt->format('U.u') : '';

        return '"'.hash('sha256', $model->getMorphClass().'|'.$model->getKey().'|'.$stamp).'"';
    }

    /**
     * Rejects an update when the client sent If-Match for a version that is no longer current.
     */
    public static function assertCurrent(Request $request, Model $model): void
    {
        $expected = $request->header('If-Match');
        if ($expected === null || $expected === '*') {
            return;
        }
        $current = self::for($model);
        $candidates = array_map(trim(...), explode(',', $expected));
        if (! in_array($current, $candidates, true) && ! in_array('W/'.$current, $candidates, true)) {
            throw new ActionFailed(__('netkeep.api.precondition_failed'), 412, 'precondition_failed');
        }
    }
}
