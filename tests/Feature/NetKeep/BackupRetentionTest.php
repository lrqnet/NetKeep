<?php

namespace Tests\Feature\NetKeep;

use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Models\Organization;
use App\Models\UpdateOperation;
use App\Services\BackupRetentionService;
use App\Services\GoogleDriveClient;
use App\Services\UpdateSnapshotService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use Tests\TestCase;

class BackupRetentionTest extends TestCase
{
    use RefreshDatabase;

    public function test_general_retention_never_deletes_internal_update_snapshots(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.backup_path' => $root]);
        File::ensureDirectoryExists($root.'/netkeep/2026/01');
        File::put($root.'/netkeep/2026/01/snapshot.nkb', 'encrypted snapshot');
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $destination = BackupDestination::query()->create([
            'type' => 'local', 'name' => 'Internal recovery', 'enabled' => true, 'is_system' => true, 'config' => [],
        ]);
        $archive = BackupArchive::query()->create([
            'backup_destination_id' => $destination->id, 'status' => 'completed',
            'path' => 'netkeep/2026/01/snapshot.nkb', 'encryption_mode' => 'password',
            'size' => 18, 'started_at' => now()->subDays(40), 'completed_at' => now()->subDays(40),
        ]);

        $this->assertSame(0, app(BackupRetentionService::class)->prune());
        $this->assertFileExists($root.'/netkeep/2026/01/snapshot.nkb');
        $this->assertDatabaseHas('backup_archives', ['id' => $archive->id]);
    }

    public function test_local_full_backup_retention_never_touches_git_history(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.backup_path' => $root]);
        File::ensureDirectoryExists($root.'/netkeep/2026/01');
        File::put($root.'/netkeep/2026/01/old.nkb', 'encrypted');
        File::ensureDirectoryExists($root.'/git/repository/.git');
        File::put($root.'/git/repository/keep', 'history');
        Organization::query()->firstOrFail()->update([
            'settings' => ['full_backup_retention_days' => 30],
        ]);
        $destination = BackupDestination::query()->create([
            'type' => 'local',
            'name' => 'Local',
            'enabled' => true,
            'config' => ['encryption_mode' => 'password', 'password' => 'long-recovery-password'],
        ]);
        BackupArchive::query()->create([
            'backup_destination_id' => $destination->id,
            'status' => 'completed',
            'path' => 'netkeep/2026/01/old.nkb',
            'encryption_mode' => 'password',
            'size' => 9,
            'started_at' => now()->subDays(40),
            'completed_at' => now()->subDays(40),
        ]);

        $this->assertSame(1, app(BackupRetentionService::class)->prune());
        $this->assertFileDoesNotExist($root.'/netkeep/2026/01/old.nkb');
        $this->assertFileExists($root.'/git/repository/keep');
        $this->assertDatabaseCount('backup_archives', 0);
    }

    public function test_google_drive_retention_deletes_only_the_recorded_file(): void
    {
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $config = ['client_id' => 'fixture', 'client_secret' => 'fixture-secret', 'refresh_token' => 'fixture-refresh'];
        $destination = BackupDestination::query()->create([
            'type' => 'google_drive', 'name' => 'Drive fixture', 'enabled' => true, 'config' => $config,
        ]);
        BackupArchive::query()->create([
            'backup_destination_id' => $destination->id, 'status' => 'completed',
            'path' => 'netkeep/google-drive/file_fixture', 'encryption_mode' => 'password',
            'size' => 9, 'started_at' => now()->subDays(40), 'completed_at' => now()->subDays(40),
        ]);
        $drive = $this->mock(GoogleDriveClient::class);
        $drive->shouldReceive('delete')->once()->with($config, 'file_fixture');

        $this->assertSame(1, app(BackupRetentionService::class)->prune());
        $this->assertDatabaseCount('backup_archives', 0);
    }

    public function test_google_drive_retention_keeps_the_archive_record_when_remote_deletion_fails(): void
    {
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $destination = BackupDestination::query()->create([
            'type' => 'google_drive', 'name' => 'Drive fixture', 'enabled' => true, 'config' => [],
        ]);
        BackupArchive::query()->create([
            'backup_destination_id' => $destination->id, 'status' => 'completed',
            'path' => 'netkeep/google-drive/file_fixture', 'encryption_mode' => 'password',
            'size' => 9, 'started_at' => now()->subDays(40), 'completed_at' => now()->subDays(40),
        ]);
        $drive = $this->mock(GoogleDriveClient::class);
        $drive->shouldReceive('delete')->once()->andThrow(new \RuntimeException('google_drive_delete_failed'));

        try {
            app(BackupRetentionService::class)->prune();
            $this->fail('A remote deletion failure was ignored.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('google_drive_delete_failed', $exception->getMessage());
            $this->assertDatabaseCount('backup_archives', 1);
        }
    }

    public function test_local_retention_keeps_the_archive_record_when_deletion_fails(): void
    {
        $root = $this->fixtureDirectory();
        $path = $root.'/netkeep/old.nkb';
        config(['netkeep.backup_path' => $root]);
        File::ensureDirectoryExists(dirname($path));
        File::put($path, 'encrypted');
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $destination = BackupDestination::query()->create(['type' => 'local', 'name' => 'Local', 'enabled' => true, 'config' => []]);
        $archive = BackupArchive::query()->create([
            'backup_destination_id' => $destination->id, 'status' => 'completed', 'path' => 'netkeep/old.nkb',
            'encryption_mode' => 'password', 'size' => 9, 'started_at' => now()->subDays(40), 'completed_at' => now()->subDays(40),
        ]);
        File::partialMock()->shouldReceive('delete')->once()->with($path)->andReturn(false);

        try {
            app(BackupRetentionService::class)->prune();
            $this->fail('A failed deletion must not remove the archive record.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('backup_retention_delete_failed', $exception->getMessage());
        }

        $this->assertDatabaseHas('backup_archives', ['id' => $archive->id]);
        $this->assertFileExists($path);
    }

    public function test_snapshot_retention_keeps_the_archive_record_when_deletion_fails(): void
    {
        $root = $this->fixtureDirectory();
        $path = $root.'/netkeep/snapshot.nkb';
        config(['netkeep.backup_path' => $root, 'netkeep.updates.snapshot_retention' => 0]);
        File::ensureDirectoryExists(dirname($path));
        File::put($path, 'encrypted');
        $destination = BackupDestination::query()->create(['type' => 'local', 'name' => 'Internal recovery', 'enabled' => true, 'is_system' => true, 'config' => []]);
        $archive = BackupArchive::query()->create([
            'backup_destination_id' => $destination->id, 'status' => 'completed', 'path' => 'netkeep/snapshot.nkb',
            'encryption_mode' => 'password', 'size' => 9, 'started_at' => now(), 'completed_at' => now(),
        ]);
        File::partialMock()->shouldReceive('delete')->once()->with($path)->andReturn(false);

        try {
            app(UpdateSnapshotService::class)->prune();
            $this->fail('A failed deletion must not remove the snapshot record.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('backup_retention_delete_failed', $exception->getMessage());
        }

        $this->assertDatabaseHas('backup_archives', ['id' => $archive->id]);
        $this->assertFileExists($path);
    }

    public function test_update_snapshot_retention_keeps_recent_and_failed_operation_archives(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.backup_path' => $root, 'netkeep.updates.snapshot_retention' => 3]);
        File::ensureDirectoryExists($root.'/netkeep');
        $destination = BackupDestination::query()->create(['type' => 'local', 'name' => 'Internal recovery', 'enabled' => true, 'is_system' => true, 'config' => []]);
        $archives = [];
        foreach (range(1, 5) as $age) {
            $relative = 'netkeep/snapshot-'.$age.'.nkb';
            File::put($root.'/'.$relative, 'encrypted');
            $archives[$age] = BackupArchive::query()->create([
                'backup_destination_id' => $destination->id, 'status' => 'completed', 'path' => $relative,
                'encryption_mode' => 'password', 'size' => 9, 'started_at' => now()->subDays($age), 'completed_at' => now()->subDays($age),
            ]);
        }
        $operation = UpdateOperation::query()->create([
            'uuid' => (string) Str::uuid(), 'organization_id' => Organization::query()->firstOrFail()->id,
            'snapshot_archive_id' => $archives[4]->id, 'trigger' => 'manual', 'status' => 'failed',
            'from_version' => '1.0.0', 'to_version' => '1.0.1', 'compatibility' => 'same_major', 'requested_at' => now(),
        ]);

        app(UpdateSnapshotService::class)->prune();

        foreach (range(1, 4) as $age) {
            $this->assertDatabaseHas('backup_archives', ['id' => $archives[$age]->id]);
            $this->assertFileExists($root.'/netkeep/snapshot-'.$age.'.nkb');
        }
        $this->assertDatabaseMissing('backup_archives', ['id' => $archives[5]->id]);
        $this->assertFileDoesNotExist($root.'/netkeep/snapshot-5.nkb');
        $this->assertSame($archives[4]->id, $operation->refresh()->snapshot_archive_id);
    }
}
