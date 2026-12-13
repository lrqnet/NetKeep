<?php

namespace Tests\Feature\NetKeep;

use App\Services\RestoreDrillReport;
use Illuminate\Support\Facades\File;
use RuntimeException;
use Tests\TestCase;

class RestoreDrillTest extends TestCase
{
    protected bool $withCompletedSetup = false;

    private string $original;

    private string $storage;

    protected function setUp(): void
    {
        parent::setUp();

        $this->original = storage_path();
        $this->storage = storage_path('framework/drill-'.bin2hex(random_bytes(8)));
        $this->app->useStoragePath($this->storage);
    }

    protected function tearDown(): void
    {
        $this->app->useStoragePath($this->original);
        File::deleteDirectory($this->storage);
        parent::tearDown();
    }

    public function test_only_the_latest_checked_summary_is_available(): void
    {
        $reports = app(RestoreDrillReport::class);
        $this->assertNull($reports->latest());
        $success = $this->summary();
        $reports->import(json_encode($success, JSON_THROW_ON_ERROR));
        $this->assertSame($success, $reports->latest());

        $failure = $success;
        $failure['checked_at'] = gmdate('Y-m-d\TH:i:s\Z');
        $failure['status'] = 'failed';
        $failure['git_ok'] = false;
        $reports->import(json_encode($failure, JSON_THROW_ON_ERROR));

        try {
            $reports->import(json_encode($success, JSON_THROW_ON_ERROR));
            $this->fail('An older result must not replace the last check.');
        } catch (RuntimeException $error) {
            $this->assertSame('restore_drill_outdated', $error->getMessage());
        }
        $this->assertSame($failure, $reports->latest());
    }

    public function test_invalid_or_sensitive_data_is_rejected_on_import_and_read(): void
    {
        $reports = app(RestoreDrillReport::class);
        $path = storage_path('app/private/restore-drill.json');
        File::ensureDirectoryExists(dirname($path), 0700);
        foreach ([
            ['message' => 'sensitive'],
            ['status' => 'failed'],
            ['git_ok' => false],
            ['database_ok' => 1],
            ['duration_seconds' => -10],
            ['checked_at' => "2026-01-01T00:00:00Z\0"],
            ['checked_at' => gmdate('Y-m-d\TH:i:s\Z', time() + 3600)],
            ['data_age_seconds' => null],
            ['data_age_seconds' => str_repeat('x', 2048)],
        ] as $invalid) {
            $data = json_encode($invalid + $this->summary(), JSON_THROW_ON_ERROR);
            try {
                $reports->import($data);
                $this->fail('Invalid data must not be imported.');
            } catch (RuntimeException $error) {
                $this->assertSame('restore_drill_invalid', $error->getMessage());
            }
            File::put($path, $data);
            $this->assertNull($reports->latest());
        }
    }

    /** @return array<string, mixed> */
    private function summary(): array
    {
        return [
            'status' => 'passed',
            'checked_at' => gmdate('Y-m-d\TH:i:s\Z', time() - 60),
            'git_ok' => true,
            'database_ok' => true,
            'duration_seconds' => 60,
            'data_age_seconds' => 1234,
        ];
    }
}
