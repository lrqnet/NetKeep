<?php

namespace Tests\Unit;

use App\Services\BackupV2Validator;
use Illuminate\Config\Repository;
use Illuminate\Container\Container;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Support\Facades\File;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use RuntimeException;

class BackupV2VersionTest extends TestCase
{
    public static function versions(): iterable
    {
        yield 'candidate restores E2E backup' => ['v1.1.0', '1.0.3', true];
        yield 'plain version restores release tag' => ['1.1.0', 'v1.0.13', true];
        yield 'two release tags' => ['v1.1.0', 'v1.0.13', true];
        yield 'two plain versions' => ['1.1.0', '1.0.13', true];
        yield 'development reader' => ['dev', 'v1.0.13', true];
        yield 'development archive' => ['v1.1.0', 'dev', true];
        yield 'two development builds' => ['dev', 'dev', true];
        yield 'different tagged majors' => ['v2.0.0', 'v1.0.13', false];
        yield 'different plain majors' => ['2.0.0', '1.0.13', false];
        yield 'malformed archive' => ['1.1.0', '1.invalid', false];
        yield 'two invalid values' => ['invalid', 'invalid', false];
        yield 'missing version on development reader' => ['dev', null, false];
        yield 'non-string version' => ['v1.1.0', ['v1.0.13'], false];
    }

    #[DataProvider('versions')]
    public function test_manifest_version_compatibility(string $current, mixed $backup, bool $compatible): void
    {
        if (! $compatible) {
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage('restore_major_version_incompatible');
        }
        $this->validateManifest($current, $backup, ['database/00000001.sqlpart' => 'SELECT 1;'], 1, 'SELECT 1;');
    }

    public function test_database_parts_are_checked_in_numeric_order(): void
    {
        $this->validateManifest('v1.1.0', 'v1.1.0', [
            'database/00000002.sqlpart' => 'SELECT 2;',
            'database/00000001.sqlpart' => 'SELECT 1;',
        ], 2, 'SELECT 1;SELECT 2;');
    }

    public function test_individually_hashed_part_outside_the_database_digest_is_rejected(): void
    {
        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('restore_database_chunk_set_mismatch');
        $this->validateManifest('v1.1.0', 'v1.1.0', [
            'database/00000001.sqlpart' => 'SELECT 1;',
            'database/00000002.sqlpart' => 'SELECT 2;',
        ], 1, 'SELECT 1;');
    }

    public function test_database_chunk_count_cannot_hide_a_gap(): void
    {
        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('restore_database_chunk_set_mismatch');
        $this->validateManifest('v1.1.0', 'v1.1.0', [
            'database/00000001.sqlpart' => 'SELECT 1;',
            'database/00000003.sqlpart' => 'SELECT 3;',
        ], 2, 'SELECT 1;SELECT 3;');
    }

    /** @param array<string, string> $parts */
    private function validateManifest(string $current, mixed $backup, array $parts, int $chunks, string $sql): void
    {
        $root = sys_get_temp_dir().'/netkeep-version-'.bin2hex(random_bytes(8));
        $files = new Filesystem;
        $previous = Container::getInstance();
        $facade = File::getFacadeApplication();
        $container = new Container;
        $container->instance('config', new Repository(['netkeep' => ['version' => $current]]));
        Container::setInstance($container);
        File::setFacadeApplication(null);
        File::swap($files);
        try {
            $files->ensureDirectoryExists($root.'/database', 0700);
            $files->ensureDirectoryExists($root.'/secrets', 0700);
            $data = $parts + [
                'secrets/app_key' => 'base64:'.base64_encode(random_bytes(32)),
                'secrets/passkey_secret' => bin2hex(random_bytes(32)),
            ];
            $hashes = [];
            foreach ($data as $path => $contents) {
                $files->put($root.'/'.$path, $contents);
                $hashes[$path] = hash('sha256', $contents);
            }
            $manifest = [
                'format' => 2,
                'archive_uuid' => 'b9cc2424-f0cf-4287-acc4-123456789abc',
                'compression' => 'gzip',
                'files' => $hashes,
                'database' => [
                    'chunks' => $chunks,
                    'bytes' => strlen($sql),
                    'sha256' => hash('sha256', $sql),
                ],
            ];
            if ($backup !== null) {
                $manifest['netkeep_version'] = $backup;
            }
            $files->put($root.'/manifest.json', json_encode($manifest, JSON_THROW_ON_ERROR));
            $this->assertSame($manifest, (new BackupV2Validator)->validate($root, $hashes));
        } finally {
            File::clearResolvedInstance();
            File::setFacadeApplication($facade);
            Container::setInstance($previous);
            $files->deleteDirectory($root);
        }
    }
}
