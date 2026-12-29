<?php

namespace App\Actions\Inventory;

use App\Models\CollectionRun;
use App\Models\CollectionRunEvent;
use Illuminate\Database\Eloquent\Relations\HasMany;

final class ReadRunEvents
{
    /** @return HasMany<CollectionRunEvent, CollectionRun> */
    public function query(CollectionRun $run, int $after = 0): HasMany
    {
        $query = $run->events();
        $query->when($after > 0, fn ($q) => $q->where('id', '>', $after))->orderBy('id');

        return $query;
    }
}
