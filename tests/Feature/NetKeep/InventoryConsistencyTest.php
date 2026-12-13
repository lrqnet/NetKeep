<?php

namespace Tests\Feature\NetKeep;

use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Models\Device;
use App\Models\InventorySource;
use App\Services\InventorySynchronizer;
use App\Services\SafeHttpClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

class InventoryConsistencyTest extends TestCase
{
    use RefreshDatabase;

    private InventorySynchronizer $sync;

    protected function setUp(): void
    {
        parent::setUp();
        Http::swap(new Factory);
        $this->sync = app(InventorySynchronizer::class);
    }

    public function test_resyncing_a_stable_primary_does_not_turn_both_sources_into_conflicts(): void
    {
        $one = $this->source('one');
        $two = $this->source('two');
        $first = $this->entry(1, 'primary', '192.0.2.1');
        $second = $this->entry(1, 'secondary', '192.0.2.1');
        Http::fakeSequence()
            ->push(['results' => [$first], 'next' => null])
            ->push(['results' => [$second], 'next' => null])
            ->push(['results' => [$first], 'next' => null])
            ->push(['results' => [$second], 'next' => null]);
        $this->sync->sync($one);
        $primary = Device::query()->sole();
        $primary->update([
            'status' => DeviceStatus::Healthy,
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
        ]);
        $this->assertSame(1, $this->sync->sync($two)['conflicts']);
        $secondary = Device::query()->where('inventory_source_id', $two->id)->sole();
        $this->assertSame(DeviceStatus::Conflict, $secondary->status);
        DB::table('backup_runs')->insert(['device_id' => $secondary->id, 'status' => 'success', 'started_at' => now()]);

        $this->assertSame(0, $this->sync->sync($one)['conflicts']);
        $this->assertTrue($primary->refresh()->enabled);
        $this->assertSame(DeviceApprovalStatus::Approved, $primary->approval_status);
        $this->sync->resolveConflict($secondary, $primary);
        $this->sync->sync($two);
        $this->assertSame(1, Device::query()->count());
        $this->assertSoftDeleted($secondary);
        $this->assertDatabaseCount('device_history_links', 1);
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $secondary->id]);
        $this->assertDatabaseHas('backup_runs', ['device_id' => $secondary->id]);
        $this->assertDatabaseCount('inventory_source_links', 1);
    }

    public function test_rename_and_address_reuse_keep_history_bound_to_the_external_device(): void
    {
        $source = $this->source('primary');
        $old = $this->entry(1, 'old', '192.0.2.1');
        $renamed = $this->entry(1, 'renamed', '192.0.2.2');
        $replacement = $this->entry(2, 'replacement', '192.0.2.1');
        Http::fakeSequence()
            ->push(['results' => [$old], 'next' => null])
            ->push(['results' => [$renamed, $replacement], 'next' => null])
            ->push(['results' => [$replacement, $renamed], 'next' => null]);
        $this->sync->sync($source);
        $device = Device::query()->sole();
        $uuid = $device->uuid;
        $device->update([
            'enabled' => true,
            'status' => DeviceStatus::Healthy,
            'approval_status' => DeviceApprovalStatus::Approved,
            'approved_resolved_addresses' => ['192.0.2.1'],
        ]);
        DB::table('backup_runs')->insert(['device_id' => $device->id, 'status' => 'success', 'started_at' => now()]);
        foreach ([1, 0] as $created) {
            $result = $this->sync->sync($source);
            $this->assertSame($created, $result['created']);
            $this->assertSame(0, $result['conflicts']);
            $this->assertSame('renamed', $device->refresh()->name);
            $this->assertSame($uuid, $device->uuid);
            $this->assertSame('192.0.2.2', $device->ip_address);
            $this->assertNull($device->approved_resolved_addresses);
            $this->assertSame(DeviceApprovalStatus::Pending, $device->approval_status);
            $this->assertFalse($device->enabled);
            $new = Device::query()->where('external_id', '2')->sole();
            $this->assertNotSame($uuid, $new->uuid);
            $this->assertFalse($new->enabled);
            $this->assertSame(0, $new->backupRuns()->count());
            $this->assertSame(1, $device->backupRuns()->count());
        }
    }

    public function test_the_same_lock_excludes_other_sources_and_manual_resolution_until_release(): void
    {
        $source = $this->source('source');
        $other = $this->source('other');
        $lock = Cache::lock('netkeep:inventory-sync', 1800);
        $this->assertTrue($lock->get());
        Http::fake(['*' => Http::response(['count' => 0, 'next' => null, 'results' => []])]);
        try {
            foreach ([
                fn () => $this->sync->sync($source),
                fn () => $this->sync->sync($other),
                fn () => $this->sync->resolveConflict(new Device, new Device),
            ] as $action) {
                try {
                    $action();
                    $this->fail('Inventory access should wait for the current writer.');
                } catch (RuntimeException $e) {
                    $this->assertSame('inventory_sync_already_running', $e->getMessage());
                }
            }
            Http::assertNothingSent();
        } finally {
            $lock->release();
        }
        $this->sync->sync($source);
        $this->assertNotNull($source->refresh()->last_synced_at);
    }

    public function test_a_repeated_librenms_record_is_not_a_complete_snapshot(): void
    {
        $source = $this->source('LibreNMS');
        $source->update(['type' => 'librenms']);
        $record = ['device_id' => 1, 'hostname' => 'router', 'ip' => '192.0.2.10'];
        Http::fakeSequence()->push(['devices' => [$record, $record]]);
        try {
            $this->sync->sync($source);
            $this->fail('Repeated records must not count as a successful page.');
        } catch (RuntimeException $e) {
            $this->assertSame('inventory_invalid_response', $e->getMessage());
        }
        $this->assertNull($source->refresh()->last_synced_at);
        $this->assertDatabaseCount('devices', 0);
    }

    public function test_batch_metrics_are_numeric_and_do_not_change_the_sync_result(): void
    {
        $source = $this->source('metrics');
        $count = max(25, min(50000, (int) getenv('NETKEEP_INVENTORY_TEST_ROWS')));
        $sequence = Http::fakeSequence();
        for ($start = 0; $start < $count; $start += 200) {
            $sequence->pushResponse(function () use ($start, $count) {
                $entries = [];
                $end = min($count, $start + 200);
                for ($i = $start; $i < $end; $i++) {
                    $entries[] = $this->entry($i + 1, 'router-'.$i, '10.1.'.intdiv($i, 250).'.'.(1 + $i % 250));
                }

                return Http::response([
                    'count' => $count,
                    'results' => $entries,
                    'next' => $end < $count ? 'http://10.0.0.1/api/dcim/devices/?offset='.$end : null,
                ]);
            });
        }
        $queries = 0;
        if (getenv('NETKEEP_INVENTORY_TEST_ROWS')) {
            DB::listen(static function () use (&$queries): void {
                $queries++;
            });
        }
        $metrics = [];
        $result = $this->sync->sync($source, static function (array $reported) use (&$metrics): void {
            $metrics = $reported;
        });
        $this->assertSame($count, $result['created']);
        $this->assertArrayNotHasKey('records', $result);
        $this->assertSame(['records', 'fetch_ms', 'apply_ms', 'lock_ms'], array_keys($metrics));
        $this->assertSame($count, $metrics['records']);
        $this->assertGreaterThanOrEqual($metrics['fetch_ms'], $metrics['lock_ms']);
        $this->assertGreaterThanOrEqual($metrics['apply_ms'], $metrics['lock_ms']);
        $this->assertEqualsWithDelta($metrics['fetch_ms'] + $metrics['apply_ms'], $metrics['lock_ms'], 1);
        if (getenv('NETKEEP_INVENTORY_TEST_ROWS')) {
            $metrics['queries'] = $queries;
            $metrics['peak_php_bytes'] = memory_get_peak_usage(true);
            fwrite(STDERR, json_encode($metrics, JSON_THROW_ON_ERROR).PHP_EOL);
        }
        $this->assertDatabaseCount('devices', $count);
        Http::assertSentCount((int) ceil($count / 200));
    }

    public static function interruptedSnapshots(): iterable
    {
        yield 'second HTTP page unavailable' => ['network'];
        yield 'first page lost at a record boundary' => ['disk'];
    }

    #[DataProvider('interruptedSnapshots')]
    public function test_a_failed_snapshot_preserves_inventory_and_releases_the_lock(string $failure): void
    {
        $source = $this->source('interrupted');
        $existing = Device::query()->create([
            'name' => 'original', 'ip_address' => '192.0.2.1', 'oxidized_model' => 'ios',
            'inventory_source_id' => $source->id, 'external_id' => '1',
        ]);
        $sync = new class(app(SafeHttpClient::class)) extends InventorySynchronizer
        {
            /** @var resource */
            public mixed $file;

            protected function openStagingFile()
            {
                return $this->file = parent::openStagingFile();
            }
        };
        $first = $this->entry(1, 'first', '192.0.2.1');
        $second = $this->entry(2, 'second', '192.0.2.2');
        $sequence = Http::fakeSequence()->push([
            'count' => 2,
            'results' => [$first],
            'next' => 'http://10.0.0.1/api/dcim/devices/?offset=1',
        ]);
        if ($failure === 'network') {
            $sequence->pushFailedConnection()->pushFailedConnection();
        } else {
            $sequence->pushResponse(function () use ($sync, $second) {
                $this->assertGreaterThan(0, ftell($sync->file));
                $this->assertTrue(ftruncate($sync->file, 0));
                $this->assertTrue(rewind($sync->file));

                return Http::response(['count' => 2, 'results' => [$second], 'next' => null]);
            });
        }
        $sequence->push(['count' => 2, 'results' => [$first, $second], 'next' => null]);
        try {
            $sync->sync($source);
            $this->fail('A partial snapshot must not be applied.');
        } catch (ConnectionException) {
            $this->assertSame('network', $failure);
        } catch (RuntimeException $error) {
            $this->assertSame('disk', $failure);
            $this->assertSame('inventory_staging_failed', $error->getMessage());
        }

        $this->assertFalse(is_resource($sync->file));
        $this->assertNull($source->refresh()->last_synced_at);
        $this->assertNull($existing->refresh()->external_missing_since);
        $this->assertSame('original', $existing->name);
        $this->assertDatabaseCount('devices', 1);
        $this->assertSame(1, $sync->sync($source)['created']);
        $this->assertSame('first', $existing->refresh()->name);
        $this->assertDatabaseCount('devices', 2);
    }

    public function test_enospc_during_staging_preserves_the_last_snapshot_and_allows_retry(): void
    {
        // Linux exposes /dev/full as character device 1:7. Never write to a substitute file.
        if (PHP_OS_FAMILY !== 'Linux' || ! is_readable('/dev/full') || ! is_writable('/dev/full')
            || filetype('/dev/full') !== 'char' || stat('/dev/full')['rdev'] !== 0x107) {
            $this->markTestSkipped('This test requires the Linux /dev/full device.');
        }

        $source = $this->source('storage');
        $source->update(['last_synced_at' => now()->subHour()]);
        $previous = $source->refresh()->last_synced_at;
        $existing = Device::query()->create([
            'name' => 'original', 'ip_address' => '192.0.2.1', 'oxidized_model' => 'ios',
            'inventory_source_id' => $source->id, 'external_id' => '1',
        ]);
        DB::table('backup_runs')->insert(['device_id' => $existing->id, 'status' => 'success', 'started_at' => now()]);
        $page = ['count' => 2, 'next' => null, 'results' => [
            $this->entry(1, 'renamed', '192.0.2.1'),
            $this->entry(2, 'added', '192.0.2.2'),
        ]];
        Http::fakeSequence()->push($page)->push($page);

        $sync = new class(app(SafeHttpClient::class)) extends InventorySynchronizer
        {
            public mixed $file;

            protected function openStagingFile()
            {
                return $this->file = fopen('/dev/full', 'r+b');
            }
        };
        try {
            $sync->sync($source);
            $this->fail('A failed staging write must abort synchronization.');
        } catch (\ErrorException $error) {
            $this->assertStringContainsString('fwrite()', $error->getMessage());
            $this->assertMatchesRegularExpression('/\berrno=28\b/', $error->getMessage());
        }

        $this->assertFalse(is_resource($sync->file));
        $this->assertEquals($previous, $source->refresh()->last_synced_at);
        $this->assertSame('original', $existing->refresh()->name);
        $this->assertNull($existing->external_missing_since);
        $this->assertDatabaseCount('devices', 1);
        $this->assertSame(1, $existing->backupRuns()->count());

        $this->assertSame(1, $this->sync->sync($source)['created']);
        $this->assertSame('renamed', $existing->refresh()->name);
        $this->assertTrue($source->refresh()->last_synced_at->isAfter($previous));
        $this->assertDatabaseCount('devices', 2);
        $this->assertSame(1, $existing->backupRuns()->count());
        Http::assertSentCount(2);
    }

    public static function incompletePages(): iterable
    {
        yield 'missing final record' => [3, 2];
        yield 'changed total' => [1, 2];
        yield 'repeated external ID' => [2, 1];
    }

    #[DataProvider('incompletePages')]
    public function test_inconsistent_pagination_does_not_commit_or_mark_devices_missing(int $count, int $id): void
    {
        $source = $this->source('netbox');
        $existing = Device::query()->create([
            'name' => 'existing', 'ip_address' => '192.0.2.99', 'oxidized_model' => 'ios',
            'inventory_source_id' => $source->id, 'external_id' => '99',
        ]);
        Http::fakeSequence()
            ->push([
                'count' => $count === 3 ? 3 : 2,
                'results' => [$this->entry(1, 'first', '192.0.2.1')],
                'next' => 'http://10.0.0.1/api/dcim/devices/?offset=1',
            ])
            ->push([
                'count' => $count,
                'results' => [$this->entry($id, 'next', '192.0.2.2')],
                'next' => null,
            ]);
        try {
            $this->sync->sync($source);
            $this->fail('An inconsistent snapshot must not change the inventory.');
        } catch (RuntimeException $e) {
            $this->assertSame('inventory_invalid_response', $e->getMessage());
        }
        Http::assertSentCount(2);
        $this->assertNull($source->refresh()->last_synced_at);
        $this->assertNull($existing->refresh()->external_missing_since);
        $this->assertDatabaseCount('devices', 1);
    }

    private function source(string $name): InventorySource
    {
        return InventorySource::query()->create([
            'name' => $name,
            'type' => 'netbox',
            'base_url' => 'http://10.0.0.1',
            'token' => 'fixture',
            'enabled' => true,
            'sync_interval' => 900,
        ]);
    }

    /** @return array<string, mixed> */
    private function entry(int $id, string $name, string $ip): array
    {
        return [
            'id' => $id,
            'name' => $name,
            'status' => ['value' => 'active'],
            'primary_ip4' => ['address' => $ip.'/24'],
            'tags' => [],
        ];
    }
}
