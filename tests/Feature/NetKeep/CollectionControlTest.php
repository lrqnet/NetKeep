<?php

namespace Tests\Feature\NetKeep;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\RiskLevel;
use App\Enums\UserRole;
use App\Exceptions\GitRepositoryUnavailable;
use App\Jobs\DispatchCollections;
use App\Jobs\SendAlert;
use App\Models\BackupRun;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\Organization;
use App\Models\Site;
use App\Models\User;
use App\Services\BackupReconciler;
use App\Services\CollectionOrchestrator;
use App\Services\CollectionRequestService;
use App\Services\CollectionRiskService;
use App\Services\CollectionRunService;
use App\Services\DeviceApprovalService;
use App\Services\GitHistory;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;
use App\Services\SshHostKeyScanner;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Validation\ValidationException;
use Mockery;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class CollectionControlTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_one_pending_collection_can_exist_per_device(): void
    {
        $device = $this->approvedDevice('198.51.100.31');
        $collections = app(CollectionRequestService::class);

        $first = $collections->request($device, CollectionTrigger::Manual);
        $second = $collections->request($device, CollectionTrigger::Scheduled);

        $this->assertSame($first->id, $second->id);
        $this->assertDatabaseCount('collection_runs', 1);
    }

    public function test_manual_collection_respects_the_five_minute_cooldown(): void
    {
        $device = $this->approvedDevice('198.51.100.32');
        $device->update(['manual_cooldown_until' => now()->addMinutes(5)]);

        $this->expectException(ValidationException::class);
        app(CollectionRequestService::class)->request($device, CollectionTrigger::Manual);
    }

    public function test_manual_http_request_kicks_the_dispatcher_without_waiting_for_the_scheduler(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.62');
        $user = User::factory()->create(['role' => UserRole::Operator]);

        $this->actingAs($user)
            ->post(route('devices.collect', $device))
            ->assertRedirect();

        Queue::assertPushed(DispatchCollections::class);
        $this->assertDatabaseHas('collection_runs', [
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Manual->value,
            'status' => CollectionRunStatus::Queued->value,
        ]);
    }

    public function test_failed_collections_retry_after_one_five_and_fifteen_minutes(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.33');
        $runs = app(CollectionRunService::class);
        $expectedDelays = [60, 300, 900];
        $run = CollectionRun::query()->create([
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Scheduled,
            'status' => CollectionRunStatus::Running,
            'attempt' => 1,
            'scheduled_for' => now(),
            'started_at' => now(),
        ]);

        foreach ($expectedDelays as $delay) {
            $before = now();
            $runs->fail($run, 'simulated_failure');
            $retry = CollectionRun::query()
                ->where('parent_id', $run->id)
                ->firstOrFail();
            $this->assertSame(CollectionRunStatus::Cooldown, $retry->status);
            $this->assertTrue(
                $retry->scheduled_for->between(
                    $before->copy()->addSeconds($delay - 1),
                    $before->copy()->addSeconds($delay + 2),
                ),
            );
            $retry->update([
                'status' => CollectionRunStatus::Running,
                'started_at' => now(),
            ]);
            $run = $retry;
        }

        $runs->fail($run, 'simulated_failure');
        $this->assertFalse(CollectionRun::query()->where('parent_id', $run->id)->exists());
        $this->assertSame(4, $device->refresh()->consecutive_failures);
        Queue::assertPushed(SendAlert::class, 1);
    }

    public function test_polling_first_then_duplicate_failure_and_success_open_and_close_one_incident(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.65');
        $device->update(['overdue_alerted_at' => now()->subDay()]);
        $run = $this->queuedRun($device);
        $run->update(['status' => CollectionRunStatus::Running, 'started_at' => now()->subSeconds(10)]);
        $history = Mockery::mock(GitHistory::class);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'failed', 'end' => now()->toIso8601String()],
        ]]);
        $reconciler = app(BackupReconciler::class);
        $this->assertSame(1, $reconciler->reconcile($history, $oxidized)['failed']);
        app(CollectionRunService::class)->fail($run, 'engine_failure');
        $this->assertSame(1, $device->refresh()->consecutive_failures);
        $this->assertSame(DeviceStatus::Failing, $device->status);
        $retry = $device->collectionRuns()->where('parent_id', $run->id)->firstOrFail();
        $this->travel(61)->seconds();
        $retry->update(['status' => CollectionRunStatus::Running, 'started_at' => now()]);
        $history->shouldReceive('versions')->once()->andReturn([[
            'hash' => str_repeat('e', 40),
            'date' => now()->toIso8601String(),
            'author' => 'NetKeep',
            'subject' => 'backup from netkeep:'.$retry->uuid,
        ]]);
        $this->assertSame(1, $reconciler->reconcileRun($retry, $history, now())['recovered']);
        $this->assertSame(0, $reconciler->reconcileRun($retry, $history, now())['recovered']);
        $this->assertSame(DeviceStatus::Healthy, $device->refresh()->status);
        $this->assertNull($device->overdue_alerted_at);
        $this->assertSame(0, $device->consecutive_failures);
        $this->assertDatabaseCount('backup_runs', 1);
        Queue::assertPushed(SendAlert::class, 2);
        Queue::assertPushed(SendAlert::class, fn (SendAlert $job): bool => $job->event === 'failure');
        Queue::assertPushed(SendAlert::class, fn (SendAlert $job): bool => $job->event === 'recovery' && $job->afterCommit);
    }

    /** @return array<string, array{string, string}> */
    public static function engineFailures(): array
    {
        return [
            'legacy failure' => ['failed', 'engine_failure'],
            'failed input' => ['fail', 'engine_failure'],
            'no connection' => ['no_connection', 'engine_failure'],
            'job deadline' => ['timelimit', 'collection_timelimit'],
        ];
    }

    #[DataProvider('engineFailures')]
    public function test_polling_ignores_a_different_attempt_even_when_its_end_time_is_recent(string $status, string $error): void
    {
        $this->freezeSecond();
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.69');
        $run = $this->queuedRun($device);
        $run->update(['status' => CollectionRunStatus::Running, 'started_at' => now()->subSeconds(10)]);
        $history = $this->mock(GitHistory::class);
        $history->shouldReceive('versions')->once()->andReturn([]);
        $oxidized = $this->mock(OxidizedClient::class);
        $result = fn (string $uuid): array => [[
            'name' => $device->uuid,
            'last' => ['status' => $status, 'netkeep_run_uuid' => $uuid, 'end' => now()->toIso8601String()],
        ]];
        $oxidized->shouldReceive('nodes')->twice()->andReturn(
            $result('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
            $result($run->uuid),
        );

        $reconciler = app(BackupReconciler::class);
        $this->assertSame(0, $reconciler->reconcile(app(GitHistory::class), app(OxidizedClient::class))['failed']);
        $this->assertSame(CollectionRunStatus::Running, $run->refresh()->status);
        $this->assertSame(1, $reconciler->reconcile(app(GitHistory::class), app(OxidizedClient::class))['failed']);
        $this->assertSame(CollectionRunStatus::Failed, $run->refresh()->status);
        $this->assertSame($error, $run->error_code);
        Queue::assertPushed(SendAlert::class, 1);
    }

    public function test_expiring_a_production_run_once_releases_the_slot_for_waiting_work(): void
    {
        $this->freezeSecond();
        Queue::fake();
        Organization::query()->firstOrFail()->update(['settings' => ['collection_concurrency' => 1]]);
        $device = $this->approvedDevice('198.51.100.66');
        $run = $this->queuedRun($device);
        $run->update(['status' => CollectionRunStatus::Running, 'started_at' => now()->subSeconds(79)]);
        $waiting = $this->queuedRun($this->approvedDevice('198.51.100.67'));
        $orchestrator = app(CollectionOrchestrator::class);
        $this->assertSame(0, $orchestrator->tick()['dispatched']);
        $this->travel(2)->seconds();
        $this->assertSame(1, $orchestrator->tick()['dispatched']);
        $this->assertSame(CollectionRunStatus::Dispatched, $waiting->refresh()->status);
        $this->assertSame(CollectionRunStatus::Failed, $run->refresh()->status);
        $this->assertSame('collection_timelimit', $run->error_code);
        $orchestrator->tick();
        Queue::assertPushed(SendAlert::class, 1);
        Queue::assertPushed(DispatchCollections::class, fn (DispatchCollections $job): bool => $job->refillOnly);
    }

    public function test_production_polling_and_diagnostic_results_do_not_change_each_others_health(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.68');
        $device->update(['status' => DeviceStatus::Failing, 'consecutive_failures' => 2]);
        $run = $this->queuedRun($device);
        $run->update([
            'trigger' => CollectionTrigger::Diagnostic,
            'status' => CollectionRunStatus::Running, 'started_at' => now()->subSeconds(120),
        ]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldNotReceive('versions');
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'success', 'end' => now()->toIso8601String()],
        ]]);
        app(BackupReconciler::class)->reconcile($history, $oxidized);
        $this->assertSame(CollectionRunStatus::Running, $run->refresh()->status);
        app(CollectionRunService::class)->succeed($run);
        $this->assertSame(CollectionRunStatus::Succeeded, $run->refresh()->status);
        $this->assertSame(DeviceStatus::Failing, $device->refresh()->status);
        $this->assertSame(2, $device->consecutive_failures);
        $this->assertNull($device->last_backup_at);
        Queue::assertNothingPushed();
    }

    public function test_an_earlier_attempts_engine_result_and_commit_cannot_resolve_a_new_attempt(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.69');
        $device->update(['status' => DeviceStatus::Failing]);
        $run = $this->queuedRun($device);
        $run->update(['status' => CollectionRunStatus::Running, 'started_at' => now()->subSeconds(10)]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldReceive('versions')->once()->andReturn([[
            'hash' => str_repeat('b', 40),
            'date' => now()->toIso8601String(),
            'author' => 'NetKeep',
            'subject' => 'backup from netkeep:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        ]]);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'success', 'start' => now()->subMinutes(2)->toIso8601String(), 'end' => now()->toIso8601String()],
        ]]);
        app(BackupReconciler::class)->reconcile($history, $oxidized);
        $this->assertSame(CollectionRunStatus::Running, $run->refresh()->status);
        $this->assertSame(DeviceStatus::Failing, $device->refresh()->status);
        Queue::assertNothingPushed();
    }

    public function test_confirmed_ssh_key_change_pauses_collection_and_sends_only_one_security_alert(): void
    {
        Queue::fake();
        $device = $this->approvedDevice('198.51.100.70');
        $device->update(['ssh_host_key_fingerprint' => 'SHA256:old']);
        $run = $this->queuedRun($device);
        $run->update(['status' => CollectionRunStatus::Dispatched]);
        $this->mock(SshHostKeyScanner::class)->shouldReceive('scan')->once()->andReturn(['fingerprint' => 'SHA256:new']);
        $this->mock(KnownHostsWriter::class)->shouldReceive('write')->once();
        app(CollectionRunService::class)->dispatch($run);
        app(DeviceApprovalService::class)->hostKeyChanged($device);
        $this->assertSame(CollectionRunStatus::Cancelled, $run->refresh()->status);
        $this->assertSame('ssh_host_key_changed', $run->error_code);
        $this->assertFalse($device->refresh()->enabled);
        $this->assertSame(DeviceApprovalStatus::HostKeyChanged, $device->approval_status);
        Queue::assertPushed(SendAlert::class, 1);
        Queue::assertPushed(SendAlert::class, fn (SendAlert $job): bool => $job->event === 'ssh_host_key_changed'
            && $job->context['device_id'] === $device->id && $job->afterCommit);
    }

    public function test_concurrent_refill_is_a_noop_while_the_orchestrator_lock_is_held(): void
    {
        Queue::fake();
        $this->queuedRun($this->approvedDevice('198.51.100.73'));
        Cache::lock('netkeep:collection-orchestrator', 55)->get(function (): void {
            $this->assertSame(['scheduled' => 0, 'dispatched' => 0], app(CollectionOrchestrator::class)->tick(true));
        });
        Queue::assertNothingPushed();
    }

    public function test_restore_markers_pause_scheduling_and_refill_dispatch(): void
    {
        Queue::fake();
        $path = sys_get_temp_dir().'/netkeep-collection-'.bin2hex(random_bytes(8));
        mkdir($path, 0700);
        config(['netkeep.restore_inbox' => $path]);
        $orchestrator = app(CollectionOrchestrator::class);
        $this->approvedDevice('198.51.100.71')->update(['next_collection_at' => now()->subMinute()]);
        $this->queuedRun($this->approvedDevice('198.51.100.72'));
        try {
            foreach (['.draining', '.maintenance'] as $marker) {
                touch($path.'/'.$marker);
                $orchestrator->refillAfterCommit();
                $this->assertSame(['scheduled' => 0, 'dispatched' => 0], $orchestrator->tick());
                $this->assertSame(['scheduled' => 0, 'dispatched' => 0], $orchestrator->tick(true));
                unlink($path.'/'.$marker);
            }
            Queue::assertNothingPushed();
            $this->assertSame(['scheduled' => 1, 'dispatched' => 2], $orchestrator->tick());
        } finally {
            foreach (['.draining', '.maintenance'] as $marker) {
                if (is_file($path.'/'.$marker)) {
                    unlink($path.'/'.$marker);
                }
            }
            rmdir($path);
        }
    }

    public function test_a_device_locked_by_inventory_stays_due_without_blocking_other_scheduled_collections(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            $this->markTestSkipped('This test requires independent PostgreSQL sessions.');
        }

        Queue::fake();
        config(['database.connections.inventory_writer' => config('database.connections.'.DB::getDefaultConnection())]);
        $writer = DB::connection('inventory_writer');
        // Commit the fixture on the peer so both sessions can see the same row.
        $busy = DB::usingConnection('inventory_writer', fn () => $this->approvedDevice('198.51.100.74'));
        $level = DB::transactionLevel();
        DB::beginTransaction();
        try {
            $writer->table('devices')->where('id', $busy->id)->update(['next_collection_at' => now()->subMinute()]);
            $writer->beginTransaction();
            $writer->table('devices')->where('id', $busy->id)->update(['name' => 'Inventory update']);
            $free = $this->approvedDevice('198.51.100.75');
            $free->update(['next_collection_at' => now()->subMinute()]);
            DB::statement("SET LOCAL lock_timeout = '250ms'");
            $requests = app(CollectionRequestService::class);
            try {
                $requests->request($busy, CollectionTrigger::Scheduled);
                $this->fail('The scheduler must skip the locked device.');
            } catch (ModelNotFoundException $exception) {
                $this->assertSame([$busy->id], $exception->getIds());
            }
            try {
                $requests->request($busy, CollectionTrigger::Manual);
                $this->fail('Manual requests must still wait for the row lock.');
            } catch (QueryException $exception) {
                $this->assertSame('55P03', $exception->getCode());
            }

            $orchestrator = app(CollectionOrchestrator::class);
            $this->assertSame(['scheduled' => 1, 'dispatched' => 1], $orchestrator->tick());
            $this->assertSame($free->id, CollectionRun::query()->sole()->device_id);
            $this->assertTrue(Device::query()->findOrFail($busy->id)->next_collection_at?->isPast());
            $writer->rollBack();
            $this->assertSame(['scheduled' => 1, 'dispatched' => 1], $orchestrator->tick());
            $this->assertTrue(Device::query()->findOrFail($busy->id)->next_collection_at?->isFuture());
            $this->assertDatabaseCount('collection_runs', 2);
        } finally {
            DB::rollBack($level);
            $writer->rollBack(0);
            $writer->table('devices')->where('id', $busy->id)->delete();
            DB::purge('inventory_writer');
        }
    }

    public function test_dispatch_enforces_global_and_per_site_concurrency(): void
    {
        Queue::fake();
        $organization = Organization::query()->firstOrFail();
        $organization->update([
            'settings' => array_merge($organization->settings ?? [], ['collection_concurrency' => 5]),
        ]);
        $site = Site::query()->create(['name' => 'POP']);
        for ($index = 1; $index <= 25; $index++) {
            $device = $this->approvedDevice("198.51.100.{$index}", $site->id);
            $this->queuedRun($device);
        }
        for ($index = 1; $index <= 4; $index++) {
            $device = $this->approvedDevice("203.0.113.5{$index}");
            $this->queuedRun($device);
        }

        app(CollectionOrchestrator::class)->tick();

        $this->assertSame(5, CollectionRun::query()->where('status', CollectionRunStatus::Dispatched)->count());
        $this->assertSame(
            2,
            CollectionRun::query()
                ->join('devices', 'devices.id', '=', 'collection_runs.device_id')
                ->where('devices.site_id', $site->id)
                ->where('collection_runs.status', CollectionRunStatus::Dispatched)
                ->count(),
        );
    }

    public function test_success_without_a_git_change_completes_the_collection(): void
    {
        $device = $this->approvedDevice('198.51.100.60');
        $run = CollectionRun::query()->create([
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Manual,
            'status' => CollectionRunStatus::Running,
            'attempt' => 1,
            'scheduled_for' => now()->subMinute(),
            'started_at' => now()->subSeconds(10),
        ]);
        BackupRun::query()->create([
            'device_id' => $device->id,
            'status' => 'completed',
            'started_at' => now()->subDay(),
            'finished_at' => now()->subDay(),
            'git_commit' => str_repeat('a', 40),
            'changed' => false,
        ]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldReceive('versions')->andReturn([[
            'hash' => str_repeat('a', 40),
            'date' => now()->subDay()->toIso8601String(),
            'author' => 'NetKeep',
            'subject' => 'backup',
        ]]);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'success', 'end' => now()->toIso8601String()],
        ]]);

        app(BackupReconciler::class)->reconcile($history, $oxidized);

        $this->assertSame(CollectionRunStatus::Succeeded, $run->refresh()->status);
        $this->assertDatabaseHas('backup_runs', [
            'collection_run_id' => $run->id,
            'changed' => false,
        ]);
    }

    public function test_first_success_without_a_git_version_fails_closed(): void
    {
        $device = $this->approvedDevice('198.51.100.63');
        $run = CollectionRun::query()->create([
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Manual,
            'status' => CollectionRunStatus::Running,
            'attempt' => 1,
            'scheduled_for' => now()->subMinute(),
            'started_at' => now()->subSeconds(10),
        ]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldReceive('versions')->once()->andReturn([]);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'success', 'end' => now()->toIso8601String()],
        ]]);

        app(BackupReconciler::class)->reconcile($history, $oxidized);

        $this->assertSame(CollectionRunStatus::Failed, $run->refresh()->status);
        $this->assertSame('configuration_not_persisted', $run->error_code);
        $this->assertSame(DeviceStatus::Failing, $device->refresh()->status);
        $this->assertDatabaseMissing('backup_runs', ['collection_run_id' => $run->id]);
        $this->assertDatabaseHas('collection_run_events', [
            'collection_run_id' => $run->id,
            'code' => 'failure',
        ]);
    }

    public function test_unavailable_git_history_fails_without_exposing_process_details(): void
    {
        $device = $this->approvedDevice('198.51.100.64');
        $run = CollectionRun::query()->create([
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Manual,
            'status' => CollectionRunStatus::Running,
            'attempt' => 1,
            'scheduled_for' => now()->subMinute(),
            'started_at' => now()->subSeconds(10),
        ]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldReceive('versions')
            ->once()
            ->andThrow(new GitRepositoryUnavailable);
        $oxidized = Mockery::mock(OxidizedClient::class);
        $oxidized->shouldReceive('nodes')->once()->andReturn([[
            'name' => $device->uuid,
            'last' => ['status' => 'success', 'end' => now()->toIso8601String()],
        ]]);

        app(BackupReconciler::class)->reconcile($history, $oxidized);

        $this->assertSame(CollectionRunStatus::Failed, $run->refresh()->status);
        $this->assertSame('configuration_history_unavailable', $run->error_code);
        $event = $run->events()->where('code', 'failure')->firstOrFail();
        $this->assertNull($event->technical_message);
        $this->assertSame(
            ['error_code' => 'configuration_history_unavailable'],
            $event->context,
        );
    }

    public function test_collection_risk_boundaries_match_safe_mode_policy(): void
    {
        $risks = app(CollectionRiskService::class);

        $this->assertSame(RiskLevel::Critical, $risks->interval(899));
        $this->assertSame(RiskLevel::Warning, $risks->interval(900));
        $this->assertSame(RiskLevel::Normal, $risks->interval(3600));
        $this->assertSame(RiskLevel::Warning, $risks->concurrency(6));
        $this->assertSame(RiskLevel::Critical, $risks->concurrency(11));
        $this->assertSame(RiskLevel::Warning, $risks->timeout(61));
        $this->assertSame(RiskLevel::Critical, $risks->timeout(181));
    }

    private function approvedDevice(string $ip, ?int $siteId = null): Device
    {
        $device = Device::query()->create([
            'name' => 'device-'.str_replace(['.', ':'], '-', $ip),
            'ip_address' => $ip,
            'port' => 22,
            'transport' => 'ssh',
            'oxidized_model' => 'ios',
            'site_id' => $siteId,
            'backup_interval' => 3600,
            'timeout' => 20,
            'enabled' => false,
            'status' => DeviceStatus::Pending,
            'approval_status' => DeviceApprovalStatus::Pending,
            'approved_resolved_addresses' => [$ip],
            'next_collection_at' => now()->addHour(),
        ]);
        $device->forceFill([
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
            'approval_fingerprint' => app(DeviceApprovalService::class)->fingerprint($device),
        ])->save();

        return $device;
    }

    private function queuedRun(Device $device): CollectionRun
    {
        return CollectionRun::query()->create([
            'device_id' => $device->id,
            'trigger' => CollectionTrigger::Scheduled,
            'status' => CollectionRunStatus::Queued,
            'attempt' => 1,
            'scheduled_for' => now(),
        ]);
    }
}
