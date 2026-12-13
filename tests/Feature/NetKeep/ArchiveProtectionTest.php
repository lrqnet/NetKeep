<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Models\Organization;
use App\Models\User;
use App\Services\BackupRetentionService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Inertia\Testing\AssertableInertia;
use Tests\TestCase;

class ArchiveProtectionTest extends TestCase
{
    use RefreshDatabase;

    public function test_floor_protects_distinct_local_archives_that_match_their_digest(): void
    {
        $root = $this->fixtureDirectory();
        config(['netkeep.backup_path' => $root]);
        File::ensureDirectoryExists($root.'/netkeep');
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $destination = BackupDestination::query()->create([
            'type' => 'local', 'name' => 'Protected', 'enabled' => false, 'config' => [], 'minimum_copies' => 2,
        ]);
        foreach ([40, 41, 42, 43] as $age) {
            $file = "netkeep/$age.nkb";
            File::put($root.'/'.$file, $age === 40 ? 'broken' : (string) $age);
            BackupArchive::query()->create([
                'backup_destination_id' => $destination->id, 'status' => 'completed',
                'path' => $file, 'encryption_mode' => 'password', 'size' => 2, 'checksum' => hash('sha256', (string) $age),
                'started_at' => now()->subDays($age), 'completed_at' => now()->subDays($age),
            ]);
        }

        $service = app(BackupRetentionService::class);
        $this->assertSame(2, $service->prune());
        $this->assertSame(0, $service->prune());
        $this->assertFileExists($root.'/netkeep/41.nkb');
        $this->assertFileExists($root.'/netkeep/42.nkb');
        $this->assertFileDoesNotExist($root.'/netkeep/43.nkb');
    }

    public function test_a_failed_run_does_not_hide_the_successful_archive_or_change_retention(): void
    {
        $destination = BackupDestination::query()->create([
            'type' => 's3', 'name' => 'Cloud', 'enabled' => true, 'config' => [],
        ]);
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $url = "/data-protection/destinations/{$destination->id}";
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])
            ->patch($url, ['minimum_copies' => 101])->assertSessionHasErrors('minimum_copies');
        $this->patch($url, ['minimum_copies' => 1])->assertSessionHasNoErrors();
        $this->assertSame(1, $destination->refresh()->minimum_copies);
        $this->assertTrue($destination->enabled);
        foreach (['completed', 'failed'] as $status) {
            BackupArchive::query()->create([
                'backup_destination_id' => $destination->id, 'status' => $status,
                'path' => "netkeep/{$status}.nkb", 'encryption_mode' => 'password', 'size' => 30,
                'checksum' => hash('sha256', $status), 'started_at' => now()->subDays(40), 'completed_at' => now()->subDays(40),
            ]);
        }
        Organization::query()->firstOrFail()->update(['settings' => ['full_backup_retention_days' => 30]]);
        $this->assertSame(0, app(BackupRetentionService::class)->prune());
        $this->get('/data-protection')->assertInertia(fn (AssertableInertia $page) => $page
            ->where('destinations.0.last_run.status', 'failed')
            ->where('destinations.0.last_success.checksum', hash('sha256', 'completed'))
            ->where('destinations.0.minimum_copies', 1)
            ->missing('destinations.0.last_success.path'));
    }
}
