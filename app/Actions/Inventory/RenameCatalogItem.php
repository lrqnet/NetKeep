<?php

namespace App\Actions\Inventory;

use App\Services\AuditLogger;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

final class RenameCatalogItem
{
    public function handle(Request $request, Model $model, string $kind, AuditLogger $audit): Model
    {
        $data = $request->validate(['name' => ['required', 'string', $kind === 'tag' ? 'max:64' : 'max:120', Rule::unique($model->getTable(), 'name')->ignore($model)]]);
        $model->update($data);
        $audit->record('catalog.updated', $model, ['kind' => $kind, 'name' => $data['name']]);

        return $model;
    }
}
