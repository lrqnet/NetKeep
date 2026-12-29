<?php

namespace App\Actions\Inventory;

use App\Services\AuditLogger;
use Illuminate\Database\Eloquent\Model;

final class DeleteCatalogItem
{
    public function handle(Model $model, string $kind, AuditLogger $audit): void
    {
        $name = $model->getAttribute('name');
        $model->delete();
        $audit->record('catalog.deleted', metadata: ['kind' => $kind, 'name' => $name]);
    }
}
