<?php

namespace Tests\Integration;

use App\Enums\UserRole;
use App\Models\BackupDestination;
use App\Models\User;
use App\Services\BackupDecryptor;
use App\Services\BackupV2Extractor;
use App\Services\BackupV2Validator;
use App\Services\FullBackupService;
use App\Services\GoogleDriveClient;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class PortableGoogleDriveBackupTest extends TestCase
{
    protected function setUp(): void
    {
        if (! filter_var(getenv('NETKEEP_INTEGRATION_TESTS'), FILTER_VALIDATE_BOOL)) {
            $this->markTestSkipped('External service integration tests are disabled.');
        }
        parent::setUp();
        if (DB::getDriverName() !== 'pgsql') {
            $this->markTestSkipped('Portable backup integration requires PostgreSQL.');
        }
    }

    public function test_encrypted_backup_is_published_to_drive_and_can_be_validated_for_restore(): void
    {
        User::query()->where('role', UserRole::Owner)->first()
            ?? User::factory()->create(['role' => UserRole::Owner]);
        $repository = (string) config('netkeep.oxidized.git_path');
        File::ensureDirectoryExists($repository, 0770, true);
        File::ensureDirectoryExists(rtrim((string) config('netkeep.oxidized.config_path'), '/').'/model', 0770, true);
        File::ensureDirectoryExists(storage_path('app/public/branding'), 0770, true);
        File::put($repository.'/drive-fixture', 'fictional device configuration');
        $destination = BackupDestination::query()->create([
            'type' => 'google_drive', 'name' => 'Drive fixture', 'enabled' => true,
            'config' => [
                'client_id' => 'fixture-client', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh',
                'encryption_mode' => 'password', 'password' => 'fictional-recovery-password',
            ],
        ]);
        $copy = sys_get_temp_dir().'/netkeep-drive-fixture.nkb';
        $drive = $this->mock(GoogleDriveClient::class);
        $drive->shouldReceive('upload')->once()->withArgs(function ($config, $source, $name) use ($copy): bool {
            if (! str_ends_with($name, '.nkb') || str_contains(File::get($source), 'fictional device configuration')) {
                return false;
            }

            return File::copy($source, $copy);
        })->andReturn('drive_fixture_id');

        $archive = app(FullBackupService::class)->create($destination);
        $this->assertSame('completed', $archive->status);
        $this->assertSame('netkeep/google-drive/drive_fixture_id', $archive->path);
        $this->assertSame($archive->checksum, hash_file('sha256', $copy));
        $stage = sys_get_temp_dir().'/netkeep-drive-validation';
        File::deleteDirectory($stage);
        $extractor = new BackupV2Extractor($stage, (int) config('netkeep.restore_max_expanded_size'), (int) config('netkeep.restore_max_files'));
        app(BackupDecryptor::class)->stream($copy, 'fictional-recovery-password', null, fn (string $chunk) => $extractor->feed($chunk));
        $manifest = app(BackupV2Validator::class)->validate($stage, $extractor->finish());
        $this->assertSame($archive->uuid, $manifest['archive_uuid']);
        $this->assertSame('fictional device configuration', File::get($stage.'/repository/drive-fixture'));
        File::deleteDirectory($stage);
        File::delete($copy);
    }
}
