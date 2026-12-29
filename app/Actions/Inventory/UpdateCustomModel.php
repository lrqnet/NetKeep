<?php

namespace App\Actions\Inventory;

use App\Models\CustomModel;
use App\Services\AuditLogger;
use App\Services\DangerousFeatureService;
use App\Services\GuidedModelPolicy;
use App\Services\ModelRubyGenerator;
use Illuminate\Http\Request;

final class UpdateCustomModel
{
    public function __construct(
        private readonly ModelRubyGenerator $generator,
        private readonly GuidedModelPolicy $policy,
        private readonly DangerousFeatureService $dangerous,
        private readonly AuditLogger $audit,
    ) {}

    public function handle(Request $request, CustomModel $model): CustomModel
    {
        $validated = CustomModelRules::validated($request, creating: false);
        ModelSource::authorize($request, $validated['source'], $this->dangerous);
        if ($validated['source'] === 'guided') {
            $this->policy->validate((string) ($validated['base_model'] ?? $model->base_model), $validated['definition'] ?? []);
        }
        $source = $validated['source'] === 'guided'
            ? $this->generator->generate($model->slug, $validated['definition'] ?? [])
            : (string) $validated['ruby_source'];

        $model->update([
            'name' => $validated['name'],
            'source' => $validated['source'],
            'base_model' => $validated['source'] === 'guided'
                ? $validated['base_model']
                : null,
            'ruby_source' => $source,
            'definition' => $validated['definition'] ?? null,
            'version' => $model->version + 1,
            'status' => 'draft',
            'published_at' => null,
        ]);
        $this->audit->record('model.updated', $model, ['version' => $model->version]);

        return $model;
    }
}
