<?php

namespace Tests\Feature\NetKeep;

use App\Exceptions\InventorySyncBusy;
use App\Models\Device;
use App\Models\InventorySource;
use App\Models\RestoreOperation;
use App\Services\InventorySynchronizer;
use App\Services\RestoreCoordinator;
use Illuminate\Contracts\Foundation\MaintenanceMode;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Tests\TestCase;

class RestoreMaintenanceTest extends TestCase
{
    use RefreshDatabase;

    private const UUID = '12345678-1234-4123-8123-123456789abc';

    private string $root;

    private string $work;

    private MaintenanceMode $maintenance;

    private RestoreCoordinator $coordinator;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = storage_path('framework/testing-restore-maintenance');
        $this->work = $this->root.'/.operations/'.self::UUID;
        File::deleteDirectory($this->root);
        File::ensureDirectoryExists($this->work.'/stage');
        File::ensureDirectoryExists($this->root.'/storage/framework');
        $this->app->useStoragePath($this->root.'/storage');
        config([
            'netkeep.restore_inbox' => $this->root,
            'netkeep.restore_quiescence_timeout' => 0,
        ]);
        $this->maintenance = app(MaintenanceMode::class);
        $this->coordinator = app(RestoreCoordinator::class);
        File::put($this->work.'/stage/untouched', 'prepared backup');
        File::put($this->work.'/state.json', json_encode([
            'operation_uuid' => self::UUID,
            'status' => 'prepared',
            'stage' => $this->work.'/stage',
            'temporary_database' => 'netkeep_restore_1234567812344123',
        ], JSON_THROW_ON_ERROR));
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->root);
        parent::tearDown();
    }

    public function test_restore_waits_for_inventory_and_preserves_its_lock_on_timeout(): void
    {
        $sync = Cache::lock(InventorySynchronizer::LOCK_NAME, 1800);
        $this->assertTrue($sync->get());
        try {
            $this->assertApplyFails('restore_quiescence_timeout');
            $this->assertReleased();
            $this->assertTrue($sync->isOwnedByCurrentProcess());
        } finally {
            $sync->release();
        }
    }

    public function test_drain_and_maintenance_block_inventory_writes_and_release_the_lock(): void
    {
        $sync = app(InventorySynchronizer::class);
        foreach (['.draining', '.maintenance'] as $marker) {
            File::put($this->root.'/'.$marker, self::UUID);
            foreach ([
                fn () => $sync->sync(new InventorySource),
                fn () => $sync->resolveConflict(new Device, new Device),
            ] as $write) {
                try {
                    $write();
                    $this->fail('Inventory writes must stop during a restore.');
                } catch (InventorySyncBusy $error) {
                    $this->assertTrue($error->restoring);
                }
                $this->assertTrue(Cache::lock(InventorySynchronizer::LOCK_NAME, 30)->get(fn () => true));
            }
            File::delete($this->root.'/'.$marker);
        }
        Http::assertNothingSent();
    }

    public function test_timeout_during_drain_leaves_the_operation_prepared_and_retryable(): void
    {
        $this->reserveJob();
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $this->assertApplyFails('restore_quiescence_timeout');
            $this->assertReleased();
            $this->assertDatabaseCount('jobs', 1);
        }
    }

    public function test_timeout_after_a_late_reservation_releases_owned_maintenance(): void
    {
        $lateReservation = false;
        DB::listen(function (QueryExecuted $event) use (&$lateReservation): void {
            if (! $lateReservation && str_contains($event->sql, 'collection_runs') && $this->maintenance->active()) {
                $lateReservation = true;
                $this->assertSame(self::UUID, File::get($this->root.'/.maintenance'));
                $this->assertSame(self::UUID, $this->maintenance->data()['netkeep_restore']);
                $this->reserveJob();
            }
        });

        $this->assertApplyFails('restore_quiescence_timeout');
        $this->assertTrue($lateReservation);
        $this->assertReleased();
    }

    public function test_maintenance_started_by_an_operator_is_preserved(): void
    {
        $this->maintenance->activate(['status' => 503, 'retry' => 120]);
        $this->assertApplyFails('restore_maintenance_already_active');
        $this->assertSame(['status' => 503, 'retry' => 120], $this->maintenance->data());
        $this->assertFileDoesNotExist($this->root.'/.maintenance');
        $this->assertFileDoesNotExist($this->root.'/.draining');
    }

    public function test_another_operation_cannot_take_the_marker_or_the_phase_lock(): void
    {
        $other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        $this->maintenance->activate(['netkeep_restore' => $other]);
        File::put($this->root.'/.maintenance', $other);
        $this->assertApplyFails('restore_in_progress');
        $this->assertSame($other, File::get($this->root.'/.maintenance'));
        $this->assertSame($other, $this->maintenance->data()['netkeep_restore']);
        File::delete($this->root.'/.maintenance');
        $this->maintenance->deactivate();
        $lock = fopen($this->root.'/.operations/.restore.lock', 'c');
        $this->assertTrue(flock($lock, LOCK_EX | LOCK_NB));
        try {
            $this->assertApplyFails('restore_in_progress');
        } finally {
            fclose($lock);
        }
        $this->assertReleased();
    }

    public function test_interrupted_pre_swap_maintenance_can_be_cancelled_without_touching_the_active_database(): void
    {
        RestoreOperation::query()->create(['uuid' => self::UUID, 'status' => 'prepared', 'source' => 'cli']);
        $this->maintenance->activate(['netkeep_restore' => self::UUID]);
        File::put($this->root.'/.draining', self::UUID);
        File::put($this->root.'/.maintenance', self::UUID);
        File::put($this->root.'/password', 'fixture');
        File::put($this->root.'/psql', "#!/bin/sh\nprintf '%s\\n' \"\$@\" >> \"\${0%/*}/sql.log\"\n");
        chmod($this->root.'/psql', 0700);
        config([
            'netkeep.database_admin.password_path' => $this->root.'/password',
            'database.connections.pgsql.host' => $this->root.'/no-database',
        ]);
        $path = getenv('PATH');
        putenv('PATH='.$this->root);
        try {
            $this->artisan('netkeep:restore', [
                'action' => 'cancel',
                '--operation' => self::UUID,
                '--force' => true,
            ])->assertSuccessful();
        } finally {
            putenv('PATH='.$path);
        }
        $sql = File::get($this->root.'/sql.log');
        $this->assertStringContainsString('DROP DATABASE IF EXISTS "netkeep_restore_1234567812344123"', $sql);
        $this->assertSame(1, substr_count($sql, 'DROP DATABASE'));
        $this->assertDatabaseHas('restore_operations', ['uuid' => self::UUID, 'status' => 'cancelled']);
        $this->assertFalse($this->maintenance->active());
        $this->assertFileDoesNotExist($this->root.'/.maintenance');
        $this->assertFileDoesNotExist($this->root.'/.draining');
        $this->assertDirectoryDoesNotExist($this->work.'/stage');
        $this->assertApplyFails('restore_not_prepared');
    }

    private function reserveJob(): void
    {
        DB::table('jobs')->insert([
            'queue' => 'default', 'payload' => '{}', 'attempts' => 1, 'reserved_at' => time(),
            'available_at' => time(), 'created_at' => time(),
        ]);
    }

    private function assertApplyFails(string $code): void
    {
        try {
            $this->coordinator->apply(self::UUID);
            $this->fail('The restore should have stopped before changing any live data.');
        } catch (RuntimeException $exception) {
            $this->assertSame($code, $exception->getMessage());
        }
    }

    private function assertReleased(): void
    {
        $this->assertFalse($this->maintenance->active());
        $this->assertFileDoesNotExist($this->root.'/.draining');
        $this->assertFileDoesNotExist($this->root.'/.maintenance');
        $this->assertSame('prepared', File::json($this->work.'/state.json')['status']);
        $this->assertSame('prepared backup', File::get($this->work.'/stage/untouched'));
    }
}
