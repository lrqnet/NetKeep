<?php

use App\Models\CustomModel;
use App\Services\CustomModelPublisher;
use App\Services\ModelRubyGenerator;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Log;

/**
 * Regenerate guided models from their unchanged definitions. Earlier generators
 * emitted a literal carriage return that failed Ruby validation, and Oxidized
 * 1.0.0 requires binary literals for non-ASCII prompts, comments and filters.
 */
return new class extends Migration
{
    public function up(): void
    {
        $generator = app(ModelRubyGenerator::class);
        $publisher = app(CustomModelPublisher::class);

        CustomModel::query()->where('source', 'guided')->orderBy('id')->each(
            function (CustomModel $model) use ($generator, $publisher): void {
                $definition = $model->getAttribute('definition');
                $definition = is_array($definition) ? $definition : [];
                $source = $generator->generate($model->slug, $definition);
                if ($source === $model->ruby_source) {
                    return;
                }

                $previous = $model->ruby_source;
                $model->ruby_source = $source;
                if ($model->status === 'published') {
                    try {
                        $publisher->publish($model);
                    } catch (Throwable $exception) {
                        // Keep the database and the engine file consistent; the next publication retries.
                        $model->ruby_source = $previous;
                        Log::warning('custom_model_regeneration_failed', [
                            'model' => $model->slug,
                            'error' => $exception::class,
                        ]);

                        return;
                    }
                }
                $model->saveQuietly();
            },
        );
    }

    public function down(): void
    {
        // One-way: Oxidized 0.38.1 rejects binary literals when the output contains non-ASCII text.
        // After a downgrade, republish the affected models from their definitions.
    }
};
