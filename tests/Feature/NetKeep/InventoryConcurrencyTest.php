<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Exceptions\InventorySyncBusy;
use App\Models\AuditEvent;
use App\Models\Device;
use App\Models\InventorySource;
use App\Models\User;
use App\Services\InventorySynchronizer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Tests\TestCase;

class InventoryConcurrencyTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_restore_defers_manual_sync_with_a_distinct_audit_reason(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $source = $this->source();
        $inbox = $this->fixtureDirectory();
        config(['netkeep.restore_inbox' => $inbox]);
        file_put_contents($inbox.'/.draining', 'restore-fixture');

        $this->actingAs($owner)->from('/integrations')
            ->post(route('integrations.inventory.sync', $source))
            ->assertRedirect('/integrations')
            ->assertSessionHas('warning', __('netkeep.integrations.sync_restoring'))
            ->assertSessionMissing('error');

        $event = AuditEvent::query()->where('action', 'integration.inventory_deferred')->sole();
        $this->assertSame(['reason' => 'inventory_restore_in_progress'], $event->metadata);
        $this->assertNull($source->refresh()->last_error);
        $this->assertNull($source->last_synced_at);
        Http::assertNothingSent();
    }

    public function test_a_busy_inventory_warns_the_operator_without_overwriting_the_last_result(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $source = $this->source();
        $source->update(['last_synced_at' => now()->subHour(), 'last_error' => 'inventory_sync_failed']);
        $previous = $source->refresh()->last_synced_at;
        $lock = Cache::lock('netkeep:inventory-sync', 1800);
        $this->assertTrue($lock->get());
        try {
            $this->actingAs($owner)->from('/integrations')
                ->post(route('integrations.inventory.sync', $source))
                ->assertRedirect('/integrations')
                ->assertSessionHas('warning', __('netkeep.integrations.sync_deferred'))
                ->assertSessionMissing('error');
            $this->assertEquals($previous, $source->refresh()->last_synced_at);
            $this->assertSame('inventory_sync_failed', $source->last_error);
            $event = AuditEvent::query()->where('action', 'integration.inventory_deferred')->sole();
            $this->assertSame($source->id, $event->subject_id);
            $this->assertSame(['reason' => 'inventory_sync_already_running'], $event->metadata);
            $this->assertDatabaseMissing('audit_events', ['action' => 'integration.inventory_failed']);
            Http::assertNothingSent();
        } finally {
            $lock->release();
        }
    }

    public function test_the_scheduler_defers_a_busy_source_and_retries_it_on_the_next_run(): void
    {
        $source = $this->source();
        Http::swap(new Factory);
        Http::fakeSequence()->push(['results' => [], 'next' => null]);
        $lock = Cache::lock('netkeep:inventory-sync', 1800);
        $this->assertTrue($lock->get());
        try {
            $this->assertSame(0, Artisan::call('inventory:sync'));
            $this->assertStringContainsString('adiada', Artisan::output());
            $this->assertSame(1, Artisan::call('inventory:sync', ['source' => $source->id, '--metrics' => true]));
            $this->assertStringContainsString('adiada', Artisan::output());
            $this->assertNull($source->refresh()->last_synced_at);
            $this->assertNull($source->last_error);
            Http::assertNothingSent();
        } finally {
            $lock->release();
        }

        $this->assertSame(0, Artisan::call('inventory:sync'));
        $this->assertNotNull($source->refresh()->last_synced_at);
        Http::assertSentCount(1);
    }

    public function test_a_second_source_cannot_enter_during_a_write_and_can_retry_after_rollback(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            $this->markTestSkipped('This test requires independent PostgreSQL sessions.');
        }

        // RefreshDatabase wraps the first writer in a transaction. Publish its lock outside that transaction.
        $prefix = 'inventory-test-'.bin2hex(random_bytes(8)).':';
        $connection = config('database.connections.'.DB::getDefaultConnection());
        foreach (['inventory_lock', 'inventory_peer'] as $name) {
            config([
                "database.connections.{$name}" => $connection,
                "cache.stores.{$name}" => [
                    'driver' => 'database', 'table' => 'cache', 'connection' => $name,
                    'prefix' => $prefix, 'lock_lottery' => [0, 1],
                ],
            ]);
        }
        Cache::setDefaultDriver('inventory_lock');
        $peer = DB::connection('inventory_peer');
        $this->assertNotSame(DB::scalar('select pg_backend_pid()'), $peer->scalar('select pg_backend_pid()'));

        $first = $this->source();
        $ip = '192.0.2.10';
        Http::swap(new Factory);
        Http::fakeSequence()
            ->push(['results' => [['id' => 1, 'name' => 'first', 'primary_ip4' => ['address' => $ip.'/24']]], 'next' => null])
            ->push(['devices' => [['device_id' => 1, 'hostname' => 'second', 'ip' => $ip]]]);

        $peer->beginTransaction();
        try {
            $peer->statement("SET LOCAL lock_timeout = '3s'");
            $lock = $peer->table('cache_locks')->where('key', $prefix.'netkeep:inventory-sync');
            $second = InventorySource::on('inventory_peer')->create([
                'name' => 'LibreNMS', 'type' => 'librenms', 'base_url' => 'http://10.0.0.2',
                'token' => 'fixture', 'enabled' => true, 'sync_interval' => 900,
            ]);
            // Interleave both writers after the insert and before commit without timing assumptions.
            Device::created(function (Device $device) use ($first, $second, $peer, $lock): void {
                if ($device->inventory_source_id !== $first->id) {
                    return;
                }
                $this->assertTrue(Device::query()->whereKey($device->id)->exists());
                $this->assertFalse($peer->table('devices')->where('id', $device->id)->exists());
                $this->assertTrue($lock->exists());
                try {
                    $this->syncPeer($second);
                    $this->fail('The second source must not run during an inventory write.');
                } catch (InventorySyncBusy $exception) {
                    $this->assertSame('inventory_sync_already_running', $exception->getMessage());
                }
                Http::assertSentCount(1);
                $this->assertTrue($lock->exists());
                throw new RuntimeException('synthetic_write_failure');
            });

            try {
                app(InventorySynchronizer::class)->sync($first);
                $this->fail('The failed write must abort the first synchronization.');
            } catch (RuntimeException $exception) {
                $this->assertSame('synthetic_write_failure', $exception->getMessage());
            }
            $this->assertDatabaseCount('devices', 0);
            $this->assertFalse($lock->exists());
            $this->assertNull($first->refresh()->last_synced_at);
            $this->assertNull($second->refresh()->last_synced_at);
            $this->assertSame(1, $this->syncPeer($second)['created']);
            $this->assertFalse($lock->exists());
            $this->assertNotNull($second->refresh()->last_synced_at);
            $device = Device::on('inventory_peer')->sole();
            $this->assertSame($second->id, $device->inventory_source_id);
            $this->assertSame($ip, $device->ip_address);
            Http::assertSentCount(2);
        } finally {
            $peer->rollBack();
            DB::purge('inventory_peer');
            DB::purge('inventory_lock');
        }
    }

    private function source(): InventorySource
    {
        return InventorySource::query()->create([
            'name' => 'NetBox', 'type' => 'netbox', 'base_url' => 'http://10.0.0.1',
            'token' => 'fixture', 'enabled' => true, 'sync_interval' => 900,
        ]);
    }

    /** @return array<string, int> */
    private function syncPeer(InventorySource $source): array
    {
        Cache::setDefaultDriver('inventory_peer');
        try {
            return DB::usingConnection('inventory_peer', fn () => app(InventorySynchronizer::class)->sync($source));
        } finally {
            Cache::setDefaultDriver('inventory_lock');
        }
    }
}
