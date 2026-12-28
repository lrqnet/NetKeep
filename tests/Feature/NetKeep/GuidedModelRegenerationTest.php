<?php

namespace Tests\Feature\NetKeep;

use App\Models\CustomModel;
use App\Services\CustomModelPublisher;
use App\Services\ModelRubyGenerator;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class GuidedModelRegenerationTest extends TestCase
{
    use RefreshDatabase;

    public function test_stale_guided_models_are_regenerated_and_only_published_ones_are_republished(): void
    {
        $configPath = sys_get_temp_dir().'/netkeep-binary-models-'.bin2hex(random_bytes(4));
        File::ensureDirectoryExists($configPath.'/model');
        config(['netkeep.oxidized.config_path' => $configPath]);
        $legacy = "class VendorAccent < Oxidized::Model\n  prompt Regexp.new('^.*equipé[>#]\\s?$')\nend\n";
        $accent = CustomModel::query()->create([
            'name' => 'Accent', 'slug' => 'vendor_accent', 'source' => 'guided', 'status' => 'published',
            'definition' => ['prompt' => 'equipé[>#]', 'commands' => ['show running-config']],
            'ruby_source' => $legacy,
        ]);
        File::put($configPath.'/model/vendor_accent.rb', $legacy);
        $current = CustomModel::query()->create([
            'name' => 'Current', 'slug' => 'vendor_current', 'source' => 'guided', 'status' => 'published',
            'definition' => ['prompt' => '[>#]'],
            'ruby_source' => app(ModelRubyGenerator::class)->generate('vendor_current', ['prompt' => '[>#]']),
        ]);
        $stale = CustomModel::query()->create([
            'name' => 'Stale', 'slug' => 'vendor_stale', 'source' => 'guided', 'status' => 'error',
            'definition' => ['prompt' => '[>#]'], 'ruby_source' => 'stale draft source',
        ]);
        $raw = CustomModel::query()->create([
            'name' => 'Raw', 'slug' => 'vendor_raw', 'source' => 'raw', 'status' => 'draft',
            'definition' => ['prompt' => 'equipé'], 'ruby_source' => 'raw é source',
        ]);

        (require database_path('migrations/2026_12_26_000002_regenerate_guided_models.php'))->up();

        $expected = app(ModelRubyGenerator::class)->generate('vendor_accent', $accent->definition);
        $this->assertStringContainsString("equipé[>#]\\s?$'.b)", $expected);
        $this->assertSame($expected, $accent->refresh()->ruby_source);
        $this->assertSame($expected, File::get($configPath.'/model/vendor_accent.rb'));
        $this->assertSame(app(ModelRubyGenerator::class)->generate('vendor_stale', ['prompt' => '[>#]']), $stale->refresh()->ruby_source);
        $this->assertFileDoesNotExist($configPath.'/model/vendor_current.rb');
        $this->assertFileDoesNotExist($configPath.'/model/vendor_stale.rb');
        $this->assertSame('raw é source', $raw->refresh()->ruby_source);
        File::deleteDirectory($configPath);
    }

    public function test_generated_guided_models_pass_ruby_validation(): void
    {
        if (! is_executable('/usr/bin/ruby') && ! is_executable('/opt/homebrew/bin/ruby')) {
            $this->markTestSkipped('Ruby is not installed.');
        }
        $definition = ['prompt' => 'equipé[>#]', 'comment' => '« ', 'filters' => ['^secret .*$'], 'enable' => true, 'post_login' => 'terminal length 0', 'logout' => 'exit'];
        $model = new CustomModel(['slug' => 'vendor_valid', 'ruby_source' => app(ModelRubyGenerator::class)->generate('vendor_valid', $definition)]);

        $this->assertStringNotContainsString("\r", $model->ruby_source);
        $this->assertNull(app(CustomModelPublisher::class)->validate($model));
    }
}
