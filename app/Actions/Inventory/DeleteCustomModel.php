<?php

namespace App\Actions\Inventory;

use App\Models\CustomModel;
use App\Services\AuditLogger;

final class DeleteCustomModel
{
    public function __construct(private readonly AuditLogger $audit) {}

    public function handle(CustomModel $model): void
    {
        abort_if($model->status === 'published', 422, __('netkeep.models.publish_another'));
        abort_if($model->devices()->exists(), 422, __('netkeep.models.in_use'));
        $this->audit->record('model.deleted', $model, ['slug' => $model->slug]);
        $model->delete();
    }
}
