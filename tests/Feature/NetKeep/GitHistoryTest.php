<?php

namespace Tests\Feature\NetKeep;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Exceptions\GitRepositoryUnavailable;
use App\Models\BackupRun;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\DeviceGroup;
use App\Models\InventorySource;
use App\Models\User;
use App\Services\BackupReconciler;
use App\Services\CollectionRunEventService;
use App\Services\CollectionTraceCrypto;
use App\Services\GitHistory;
use App\Services\InventorySynchronizer;
use App\Services\OxidizedClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Inertia\Testing\AssertableInertia;
use Mockery;
use Symfony\Component\Process\Process;
use Tests\TestCase;

class GitHistoryTest extends TestCase
{
    use RefreshDatabase;

    public function test_merged_device_history_remains_available_with_its_original_git_path_and_collections(): void
    {
        $repository = $this->fixtureDirectory();
        File::ensureDirectoryExists($repository.'/default');
        config(['netkeep.oxidized.git_path' => $repository]);
        config(['netkeep.diagnostics.trace_path' => $this->fixtureDirectory()]);
        $this->git($repository, ['init', '--initial-branch=main']);
        $this->git($repository, ['config', 'user.name', 'NetKeep Test']);
        $this->git($repository, ['config', 'user.email', 'test@example.com']);
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '192.0.2.11', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $archived = Device::query()->create(['name' => 'previous', 'ip_address' => '192.0.2.11', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '1', 'status' => DeviceStatus::Conflict]);
        File::put($repository.'/default/'.$archived->uuid, "old version 1\n");
        $this->git($repository, ['add', '.']);
        $this->git($repository, ['commit', '-m', 'first']);
        $first = trim($this->git($repository, ['rev-parse', 'HEAD']));
        File::put($repository.'/default/'.$archived->uuid, "old version 2\n");
        $this->git($repository, ['add', '.']);
        $this->git($repository, ['commit', '-m', 'second']);
        $second = trim($this->git($repository, ['rev-parse', 'HEAD']));
        $this->git($repository, ['rm', 'default/'.$archived->uuid]);
        $this->git($repository, ['commit', '-m', 'retire old path']);
        $run = CollectionRun::query()->create(['device_id' => $archived->id, 'status' => CollectionRunStatus::Succeeded, 'trigger' => CollectionTrigger::Manual, 'scheduled_for' => now()]);
        $trace = fopen('php://temp', 'r+');
        fwrite($trace, 'fictional trace content');
        rewind($trace);
        app(CollectionTraceCrypto::class)->store($run, $trace);
        fclose($trace);
        app(CollectionRunEventService::class)->record($run, 'success');
        BackupRun::query()->create(['device_id' => $archived->id, 'status' => 'completed', 'started_at' => now(), 'git_commit' => $second]);
        app(InventorySynchronizer::class)->resolveConflict($archived, $primary);
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->get(route('configurations.show', $primary))->assertOk()->assertInertia(fn (AssertableInertia $page) => $page->where('archivedHistories.0.id', $archived->id)->where('backupRuns.data.0.device_id', $archived->id));
        $this->actingAs($owner)->get('/devices/'.$archived->id.'/configuration')->assertOk()->assertInertia(fn (AssertableInertia $page) => $page->where('historyOwner.id', $primary->id)->where('content', "old version 2\n"));
        $this->actingAs($owner)->get('/devices/'.$archived->id.'/configuration/download?revision='.$first)->assertOk()->assertSeeText('old version 1');
        $this->actingAs($owner)->get('/devices/'.$archived->id.'/configuration/download')->assertOk()->assertSeeText('old version 2');
        $this->actingAs($owner)->get('/devices/'.$archived->id.'/configuration/diff?from='.$first.'&to='.$second)->assertOk()->assertSeeText('+old version 2');
        $this->actingAs($owner)->get('/devices/'.$primary->id.'/collection-runs')->assertOk()->assertJsonPath('data.0.uuid', $run->uuid)->assertJsonPath('data.0.historical_device.id', $archived->id);
        $this->actingAs($owner)->get('/collection-runs/'.$run->uuid.'/events')->assertOk()->assertJsonPath('events.0.code', 'success');
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])->get('/collection-runs/'.$run->uuid.'/trace')->assertOk()->assertInertia(fn (AssertableInertia $page) => $page->where('run.device_id', $primary->id)->where('run.device_name', 'previous')->where('trace', 'fictional trace content'));
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])->get('/collection-runs/'.$run->uuid.'/trace/download')->assertOk()->assertSeeText('fictional trace content');
        $viewer = User::factory()->create(['role' => UserRole::Viewer]);
        $this->actingAs($viewer)->get('/devices/'.$archived->id.'/configuration')->assertOk();
        $this->actingAs($viewer)->withSession(['auth.password_confirmed_at' => time()])->get('/collection-runs/'.$run->uuid.'/trace')->assertForbidden();
        $this->actingAs($owner);
        for ($index = 0; $index < 25; $index++) {
            BackupRun::query()->create(['device_id' => $archived->id, 'status' => 'completed', 'started_at' => now()->subMinutes($index + 1)]);
        }
        $this->actingAs($owner)->get(route('configurations.show', $primary).'?backup_page=2')->assertOk()->assertInertia(fn (AssertableInertia $page) => $page->where('backupRuns.current_page', 2)->where('backupRuns.last_page', 2)->has('backupRuns.data', 1));
        $unrelated = Device::query()->create(['name' => 'deleted', 'ip_address' => '192.0.2.12', 'oxidized_model' => 'ios']);
        $unrelated->delete();
        $this->actingAs($owner)->get('/devices/'.$unrelated->id.'/configuration')->assertNotFound();
    }

    public function test_it_lists_downloads_and_diffs_committed_configurations(): void
    {
        $repository = $this->fixtureDirectory();
        config(['netkeep.oxidized.git_path' => $repository]);
        $this->git($repository, ['init', '--initial-branch=main']);
        $this->git($repository, ['config', 'user.name', 'NetKeep Test']);
        $this->git($repository, ['config', 'user.email', 'test@example.com']);
        $group = DeviceGroup::query()->create(['name' => 'core']);
        $device = Device::query()->create([
            'name' => 'router-01',
            'ip_address' => '192.0.2.10',
            'oxidized_model' => 'ios',
            'device_group_id' => $group->id,
        ]);

        $path = $repository.'/group-'.$group->id.'/'.$device->uuid;
        File::ensureDirectoryExists(dirname($path));
        File::put($path, "hostname router-01\nversion 1\n");
        $this->git($repository, ['add', '.']);
        $this->git($repository, ['commit', '-m', 'first backup']);
        $first = trim($this->git($repository, ['rev-parse', 'HEAD']));
        File::put($path, "hostname router-01\nversion 2\n");
        $this->git($repository, ['add', '.']);
        $this->git($repository, ['commit', '-m', 'second backup']);
        $second = trim($this->git($repository, ['rev-parse', 'HEAD']));

        $history = app(GitHistory::class);
        $this->assertCount(2, $history->versions($device));
        $this->assertStringContainsString('version 2', $history->content($device));
        $diff = $history->diff($device, $first, $second);
        $this->assertStringContainsString('-version 1', $diff);
        $this->assertStringContainsString('+version 2', $diff);
    }

    public function test_unavailable_repository_is_explicit_and_the_page_remains_safe(): void
    {
        $repository = $this->fixtureDirectory().'/missing';
        config(['netkeep.oxidized.git_path' => $repository]);
        $device = Device::query()->create([
            'name' => 'router-02',
            'ip_address' => '198.51.100.20',
            'oxidized_model' => 'ios',
        ]);
        $user = User::factory()->create(['role' => UserRole::Owner]);

        $this->actingAs($user)
            ->get(route('configurations.show', $device))
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('configurations/show')
                ->where('historyUnavailable', true)
                ->has('versions', 0)
                ->where('content', ''));
        $this->actingAs($user)
            ->get(route('configurations.download', $device))
            ->assertStatus(503)
            ->assertSeeText(__('netkeep.config.history_unavailable'));

        try {
            app(GitHistory::class)->versions($device);
            $this->fail('The unavailable repository should be explicit.');
        } catch (GitRepositoryUnavailable $exception) {
            $this->assertSame('git_repository_unavailable', $exception->getMessage());
            $this->assertStringNotContainsString($repository, $exception->getMessage());
        }
    }

    public function test_reconciler_reads_device_history_again_only_after_the_repository_or_device_set_changes(): void
    {
        $repository = $this->fixtureDirectory();
        File::ensureDirectoryExists($repository.'/default');
        config(['netkeep.oxidized.git_path' => $repository]);
        $this->git($repository, ['init', '--initial-branch=main']);
        $this->git($repository, ['config', 'user.name', 'NetKeep Test']);
        $this->git($repository, ['config', 'user.email', 'test@example.com']);
        $device = Device::query()->create(['name' => 'router-04', 'ip_address' => '192.0.2.40', 'oxidized_model' => 'ios', 'enabled' => true]);
        File::put($repository.'/default/'.$device->uuid, "hostname router-04\n");
        $this->git($repository, ['add', '.']);
        $this->git($repository, ['commit', '-m', 'first backup']);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->andReturn([]);
        $reconciler = app(BackupReconciler::class);

        $this->assertSame(1, $reconciler->reconcile(app(GitHistory::class), $oxidized)['created']);
        $unchanged = Mockery::mock(GitHistory::class);
        $unchanged->shouldReceive('versions')->never();
        $this->assertSame(0, $reconciler->reconcile($unchanged, $oxidized)['created']);

        File::put($repository.'/default/'.$device->uuid, "hostname router-04\nversion 2\n");
        $this->git($repository, ['commit', '-am', 'second backup']);
        $this->assertSame(1, $reconciler->reconcile(app(GitHistory::class), $oxidized)['created']);
        $this->assertSame(2, BackupRun::query()->where('device_id', $device->id)->count());

        Device::query()->create(['name' => 'router-05', 'ip_address' => '192.0.2.41', 'oxidized_model' => 'ios', 'enabled' => true]);
        $added = Mockery::mock(GitHistory::class);
        $added->shouldReceive('versions')->twice()->andReturn([]);
        $this->assertSame(0, $reconciler->reconcile($added, $oxidized)['created']);
    }

    public function test_collection_tab_can_be_opened_directly(): void
    {
        $device = Device::query()->create([
            'name' => 'router-03',
            'ip_address' => '203.0.113.20',
            'oxidized_model' => 'ios',
        ]);
        $user = User::factory()->create(['role' => UserRole::Viewer]);

        $this->actingAs($user)
            ->get(route('devices.edit', $device).'?tab=collections')
            ->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page
                ->component('devices/edit')
                ->where('initialTab', 'collections'));
    }

    /**
     * @param  array<int, string>  $arguments
     */
    private function git(string $repository, array $arguments): string
    {
        $process = new Process(['git', '-C', $repository, ...$arguments]);
        $process->mustRun();

        return $process->getOutput();
    }
}
