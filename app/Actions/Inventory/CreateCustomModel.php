<?php

namespace App\Actions\Inventory;

use App\Models\CustomModel;
use App\Services\AuditLogger;
use App\Services\DangerousFeatureService;
use App\Services\GuidedModelPolicy;
use App\Services\ModelRubyGenerator;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class CreateCustomModel
{
    public function __construct(
        private readonly ModelRubyGenerator $generator,
        private readonly GuidedModelPolicy $policy,
        private readonly DangerousFeatureService $dangerous,
        private readonly AuditLogger $audit,
    ) {}

    public function handle(Request $request): CustomModel
    {
        $validated = CustomModelRules::validated($request, creating: true);
        ModelSource::authorize($request, $validated['source'], $this->dangerous);
        if ($validated['source'] === 'guided') {
            $this->policy->validate((string) ($validated['base_model'] ?? ''), $validated['definition'] ?? []);
        }

        $slug = ($validated['slug'] ?? null) ?: Str::slug($validated['name'], '_');
        validator(['slug' => $slug], ['slug' => ['required', 'alpha_dash:ascii', 'max:120', 'unique:custom_models,slug']])->validate();
        $source = $validated['source'] === 'guided'
            ? $this->generator->generate($slug, $validated['definition'] ?? [])
            : (string) $validated['ruby_source'];

        $model = CustomModel::query()->create([
            'name' => $validated['name'],
            'slug' => $slug,
            'source' => $validated['source'],
            'base_model' => $validated['base_model'] ?? null,
            'ruby_source' => $source,
            'definition' => $validated['definition'] ?? null,
            'created_by' => $request->user()->id,
        ]);
        $this->audit->record('model.created', $model, ['source' => $model->source, 'slug' => $model->slug]);

        return $model;
    }
}
