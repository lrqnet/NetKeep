<?php

namespace Tests\Feature\NetKeep;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\InventorySource;
use App\Services\InventorySynchronizer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class InventorySynchronizerTest extends TestCase
{
    use RefreshDatabase;

    public function test_failed_later_page_does_not_apply_a_partial_inventory_update(): void
    {
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $device = Device::query()->create(['name' => 'original', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '10']);
        Http::swap(new Factory);
        Http::fakeSequence()
            ->push(['results' => [$this->netBoxDevice(10, 'changed', '10.10.0.1')], 'next' => 'http://10.0.0.1/api/dcim/devices/?limit=200&offset=200'])
            ->push(['invalid' => true]);

        try {
            app(InventorySynchronizer::class)->sync($source);
            $this->fail('An invalid later page must fail the synchronization.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('inventory_invalid_response', $exception->getMessage());
        }

        $this->assertSame('original', $device->refresh()->name);
        $this->assertNull($source->refresh()->last_synced_at);
    }

    public function test_librenms_failed_later_page_does_not_import_the_first_page(): void
    {
        $source = InventorySource::query()->create(['type' => 'librenms', 'name' => 'Source', 'base_url' => 'http://10.0.0.2', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $devices = [];
        for ($id = 1; $id <= 500; $id++) {
            $devices[] = ['device_id' => $id, 'hostname' => "device-{$id}.example.test", 'ip' => '192.0.2.1'];
        }
        Http::swap(new Factory);
        Http::fakeSequence()->push(['devices' => $devices])->push(['invalid' => true]);

        try {
            app(InventorySynchronizer::class)->sync($source);
            $this->fail('An invalid later page must fail the synchronization.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('inventory_invalid_response', $exception->getMessage());
        }

        $this->assertDatabaseCount('devices', 0);
        $this->assertNull($source->refresh()->last_synced_at);
    }

    public function test_database_failure_rolls_back_all_changes_from_the_sync(): void
    {
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $device = Device::query()->create(['name' => 'original', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '10']);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [
            $this->netBoxDevice(10, 'changed', '10.10.0.1'),
            $this->netBoxDevice(20, 'new', '10.10.0.2'),
        ], 'next' => null])]);
        DB::connection()->beforeExecuting(function (string $query, array $bindings): void {
            if (str_contains(strtolower($query), 'insert into "devices"') && in_array('20', $bindings, true)) {
                throw new \RuntimeException('simulated_database_failure');
            }
        });

        try {
            app(InventorySynchronizer::class)->sync($source);
            $this->fail('The simulated database failure must interrupt synchronization.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('simulated_database_failure', $exception->getMessage());
        }

        $this->assertSame('original', $device->refresh()->name);
        $this->assertDatabaseCount('devices', 1);
        $this->assertNull($source->refresh()->last_synced_at);
    }

    public function test_opted_in_sync_resolves_an_existing_unambiguous_conflict_and_preserves_history(): void
    {
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'enabled' => true]);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true, 'settings' => ['link_duplicates' => true]]);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '10', 'status' => DeviceStatus::Conflict]);
        DB::table('backup_runs')->insert(['device_id' => $conflict->id, 'status' => 'success', 'started_at' => now()]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(10, 'duplicate', '10.10.0.1')], 'next' => null])]);

        $result = app(InventorySynchronizer::class)->sync($source);

        $this->assertSame(1, $result['linked']);
        $this->assertSoftDeleted($conflict);
        $this->assertDatabaseHas('inventory_source_links', ['inventory_source_id' => $source->id, 'external_id' => '10', 'device_id' => $primary->id]);
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $conflict->id]);
        $this->assertDatabaseHas('backup_runs', ['device_id' => $conflict->id]);
        $this->assertDatabaseHas('audit_events', ['action' => 'integration.conflict_resolved', 'subject_id' => $primary->id]);
        $this->assertTrue($primary->refresh()->enabled);
        app(InventorySynchronizer::class)->sync($source);
        $this->assertSoftDeleted($conflict);
        $this->assertDatabaseCount('inventory_source_links', 1);
    }

    public function test_existing_conflicts_are_not_automatically_resolved_when_ambiguous_or_disabled(): void
    {
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true, 'settings' => ['link_duplicates' => true]]);
        Device::query()->create(['name' => 'one', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $other = Device::query()->create(['name' => 'two', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '10', 'status' => DeviceStatus::Conflict]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(10, 'duplicate', '10.10.0.1')], 'next' => null])]);

        $this->assertSame(0, app(InventorySynchronizer::class)->sync($source)['linked']);
        $this->assertNull($conflict->refresh()->deleted_at);
        $other->delete();
        $source->update(['settings' => ['link_duplicates' => false]]);
        $this->assertSame(0, app(InventorySynchronizer::class)->sync($source->refresh())['linked']);
        $this->assertNull($conflict->refresh()->deleted_at);
        $this->assertDatabaseCount('inventory_source_links', 0);
    }

    public function test_automatic_resolution_waits_for_active_collections(): void
    {
        Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true, 'settings' => ['link_duplicates' => true]]);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '10', 'status' => DeviceStatus::Conflict]);
        $run = CollectionRun::query()->create(['device_id' => $conflict->id, 'status' => CollectionRunStatus::Running, 'trigger' => CollectionTrigger::Manual, 'scheduled_for' => now()]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(10, 'duplicate', '10.10.0.1')], 'next' => null])]);

        $this->assertSame(0, app(InventorySynchronizer::class)->sync($source)['linked']);
        $this->assertNull($conflict->refresh()->deleted_at);
        $run->delete();
        $this->assertSame(1, app(InventorySynchronizer::class)->sync($source)['linked']);
        $this->assertSoftDeleted($conflict);
    }

    public function test_existing_conflict_can_be_linked_without_changing_primary_and_remains_linked_on_sync(): void
    {
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'enabled' => true]);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(10, 'duplicate', '10.10.0.1')], 'next' => null])]);
        $sync = app(InventorySynchronizer::class);
        $sync->sync($source);
        $duplicate = Device::query()->where('external_id', '10')->firstOrFail();
        $this->assertSame(DeviceStatus::Conflict, $duplicate->status);

        $sync->resolveConflict($duplicate, $primary);
        $this->assertSoftDeleted($duplicate);
        $this->assertTrue($primary->refresh()->enabled);
        $this->assertDatabaseHas('inventory_source_links', ['inventory_source_id' => $source->id, 'external_id' => '10', 'device_id' => $primary->id]);
        $sync->sync($source);
        $this->assertSoftDeleted($duplicate);
        $this->assertSame('primary', $primary->refresh()->name);

        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [], 'next' => null])]);
        $sync->sync($source);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(10, 'new-address', '10.10.0.2')], 'next' => null])]);
        $sync->sync($source);
        $this->assertSoftDeleted($duplicate);
        $this->assertDatabaseHas('devices', ['name' => 'new-address', 'ip_address' => '10.10.0.2', 'inventory_source_id' => $source->id, 'external_id' => '10', 'deleted_at' => null]);
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $duplicate->id]);
    }

    public function test_conflict_with_backup_history_is_archived_without_moving_history(): void
    {
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '1', 'status' => DeviceStatus::Conflict]);
        DB::table('backup_runs')->insert(['device_id' => $conflict->id, 'status' => 'success', 'started_at' => now()]);

        app(InventorySynchronizer::class)->resolveConflict($conflict, $primary);
        $this->assertDatabaseHas('backup_runs', ['device_id' => $conflict->id]);
        $this->assertSoftDeleted($conflict);
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $conflict->id, 'external_id' => '1']);
    }

    public function test_conflict_with_a_pending_collection_is_not_archived(): void
    {
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '1', 'status' => DeviceStatus::Conflict]);
        CollectionRun::query()->create(['device_id' => $conflict->id, 'status' => CollectionRunStatus::Running, 'trigger' => CollectionTrigger::Manual, 'scheduled_for' => now()]);
        try {
            app(InventorySynchronizer::class)->resolveConflict($conflict, $primary);
            $this->fail('Active collections must finish before resolving the conflict.');
        } catch (\DomainException) {
            $this->assertNull($conflict->refresh()->deleted_at);
            $this->assertDatabaseCount('device_history_links', 0);
        }
    }

    public function test_existing_secondary_links_and_older_histories_follow_the_new_primary(): void
    {
        $primary = Device::query()->create(['name' => 'new-primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $secondary = InventorySource::query()->create(['type' => 'librenms', 'name' => 'Other', 'base_url' => 'http://10.0.0.2', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '1', 'status' => DeviceStatus::Conflict]);
        $previous = Device::query()->create(['name' => 'previous', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $previous->delete();
        DB::table('device_history_links')->insert(['primary_device_id' => $conflict->id, 'archived_device_id' => $previous->id]);
        DB::table('inventory_source_links')->insert(['inventory_source_id' => $secondary->id, 'external_id' => 'other-id', 'device_id' => $conflict->id, 'matched_ip' => '10.10.0.1']);

        app(InventorySynchronizer::class)->resolveConflict($conflict, $primary);
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $previous->id]);
        $this->assertDatabaseHas('inventory_source_links', ['inventory_source_id' => $secondary->id, 'external_id' => 'other-id', 'device_id' => $primary->id]);
    }

    public function test_upgrade_recovers_old_archives_from_audit_when_the_external_link_has_disappeared(): void
    {
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios']);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $archived = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.10.0.1', 'oxidized_model' => 'ios', 'inventory_source_id' => $source->id, 'external_id' => '1']);
        $archived->delete();
        DB::table('audit_events')->insert(['action' => 'integration.conflict_resolved', 'subject_type' => Device::class, 'subject_id' => $primary->id, 'metadata' => json_encode(['archived_device_id' => $archived->id])]);
        $migration = require database_path('migrations/2026_11_08_000002_create_device_history_links_table.php');
        $migration->down();
        $migration->up();
        $this->assertDatabaseHas('device_history_links', ['primary_device_id' => $primary->id, 'archived_device_id' => $archived->id, 'external_id' => '1']);
        $this->assertNull($archived->refresh()->external_id);
    }

    public function test_site_and_tag_filters_preserve_previously_imported_devices(): void
    {
        $source = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Filtered', 'base_url' => 'http://10.0.0.1', 'token' => 'secret',
            'sync_interval' => 900, 'enabled' => true, 'settings' => ['filter_site' => 'POP Central', 'filter_tag' => 'managed'],
        ]);
        $excluded = $this->netBoxDevice(2, 'excluded', '10.0.0.12');
        $excluded['site']['name'] = 'Other';
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(1, 'included', '10.0.0.11'), $excluded], 'next' => null])]);
        app(InventorySynchronizer::class)->sync($source);
        $this->assertDatabaseCount('devices', 1);
        $device = Device::query()->firstOrFail();
        $source->update(['settings' => ['filter_site' => 'Other', 'filter_tag' => 'managed']]);
        app(InventorySynchronizer::class)->sync($source->refresh());
        $this->assertDatabaseCount('devices', 2);
        $this->assertNull($device->refresh()->external_missing_since);
    }

    public function test_secondary_source_links_existing_ip_without_overwriting_and_rechecks_changed_ip(): void
    {
        $primary = Device::query()->create([
            'name' => 'original', 'ip_address' => '10.30.0.1', 'oxidized_model' => 'ios',
            'enabled' => true, 'status' => DeviceStatus::Healthy, 'approval_status' => DeviceApprovalStatus::Approved,
        ]);
        $source = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Secondary', 'base_url' => 'http://10.0.0.3', 'token' => 'secret',
            'sync_interval' => 900, 'enabled' => true, 'settings' => ['link_duplicates' => true],
        ]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(20, 'remote-name', '10.30.0.1')], 'next' => null])]);
        $firstSync = app(InventorySynchronizer::class)->sync($source);
        $this->assertSame(1, $firstSync['linked']);
        app(InventorySynchronizer::class)->sync($source);
        $this->assertDatabaseCount('devices', 1);
        $this->assertDatabaseHas('inventory_source_links', ['device_id' => $primary->id, 'external_id' => '20']);
        $this->assertSame('original', $primary->refresh()->name);
        $this->assertTrue($primary->enabled);
        $this->assertSame(DeviceApprovalStatus::Approved, $primary->approval_status);

        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [$this->netBoxDevice(20, 'remote-name', '10.30.0.2')], 'next' => null])]);
        app(InventorySynchronizer::class)->sync($source);
        $this->assertDatabaseCount('inventory_source_links', 0);
        $new = Device::query()->where('external_id', '20')->firstOrFail();
        $this->assertFalse($new->enabled);
        $this->assertSame(DeviceApprovalStatus::Pending, $new->approval_status);
        $this->assertTrue($primary->refresh()->enabled);
    }

    public function test_librenms_links_a_device_imported_from_netbox_without_overwriting_it(): void
    {
        $netbox = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Primary', 'base_url' => 'http://10.0.0.1',
            'token' => 'secret', 'sync_interval' => 900, 'enabled' => true,
        ]);
        $libre = InventorySource::query()->create([
            'type' => 'librenms', 'name' => 'Secondary', 'base_url' => 'http://10.0.0.2',
            'token' => 'secret', 'sync_interval' => 900, 'enabled' => true,
            'settings' => ['link_duplicates' => true, 'filter_site' => 'POP Central', 'filter_tag' => 'router'],
        ]);
        Http::swap(new Factory);
        Http::fake([
            '10.0.0.1/*' => Http::response(['results' => [$this->netBoxDevice(1, 'primary', '10.20.0.1')], 'next' => null]),
            '10.0.0.2/*' => Http::response(['devices' => [[
                'device_id' => 3, 'hostname' => 'secondary', 'ip' => '10.20.0.1', 'disabled' => 0,
                'location' => 'POP Central', 'type' => 'router',
            ]]]),
        ]);
        app(InventorySynchronizer::class)->sync($netbox);
        app(InventorySynchronizer::class)->sync($libre);
        $this->assertDatabaseCount('devices', 1);
        $device = Device::query()->firstOrFail();
        $this->assertSame('primary', $device->name);
        $this->assertDatabaseHas('inventory_source_links', ['device_id' => $device->id, 'inventory_source_id' => $libre->id, 'external_id' => '3']);

        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['devices' => []])]);
        app(InventorySynchronizer::class)->sync($libre);
        $this->assertDatabaseMissing('inventory_source_links', ['inventory_source_id' => $libre->id, 'external_id' => '3']);
        $this->assertDatabaseHas('devices', ['id' => $device->id, 'name' => 'primary']);
    }

    public function test_invalid_inventory_responses_do_not_mark_existing_devices_missing(): void
    {
        foreach (['netbox', 'librenms'] as $type) {
            $source = InventorySource::query()->create([
                'type' => $type, 'name' => $type, 'base_url' => 'http://10.0.0.1',
                'token' => 'secret', 'sync_interval' => 900, 'enabled' => true,
            ]);
            $device = Device::query()->create([
                'name' => $type.'-device', 'ip_address' => $type === 'netbox' ? '10.0.0.11' : '10.0.0.12',
                'oxidized_model' => 'generic', 'inventory_source_id' => $source->id,
                'external_id' => '1', 'enabled' => true,
            ]);
            Http::swap(new Factory);
            Http::fake(['*' => Http::response(['unexpected' => []])]);

            try {
                app(InventorySynchronizer::class)->sync($source);
                $this->fail('An invalid inventory response must fail.');
            } catch (\RuntimeException $exception) {
                $this->assertSame('inventory_invalid_response', $exception->getMessage());
            }
            $this->assertNull($device->refresh()->external_missing_since);
            $this->assertTrue($device->enabled);
        }
    }

    public function test_netbox_v2_token_uses_bearer_authentication(): void
    {
        $source = InventorySource::query()->create([
            'type' => 'netbox',
            'name' => 'NetBox v2 token',
            'base_url' => 'http://10.0.0.1',
            'token' => 'nbt_examplekey.examplesecret',
            'sync_interval' => 900,
            'enabled' => true,
        ]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [], 'next' => null])]);

        app(InventorySynchronizer::class)->sync($source);

        Http::assertSent(fn (Request $request): bool => $request->hasHeader(
            'Authorization', 'Bearer nbt_examplekey.examplesecret',
        ));
    }

    public function test_librenms_accepts_string_encoded_disabled_flags(): void
    {
        $source = InventorySource::query()->create([
            'type' => 'librenms', 'name' => 'LibreNMS', 'base_url' => 'http://10.0.0.1',
            'token' => 'secret', 'sync_interval' => 900, 'enabled' => true,
        ]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['devices' => [[
            'device_id' => 1, 'hostname' => 'router.example.test', 'ip' => '10.0.0.10', 'disabled' => '0',
        ]]])]);
        app(InventorySynchronizer::class)->sync($source);
        $device = Device::query()->firstOrFail();
        $device->update(['enabled' => true, 'approval_status' => DeviceApprovalStatus::Approved]);

        app(InventorySynchronizer::class)->sync($source);

        $this->assertTrue($device->refresh()->enabled);
    }

    public function test_netbox_pagination_is_idempotent_and_preserves_netkeep_fields(): void
    {
        $source = InventorySource::query()->create([
            'type' => 'netbox',
            'name' => 'NetBox NOC',
            'base_url' => 'http://10.0.0.1',
            'token' => 'netbox-secret',
            'settings' => ['grace_period' => 300],
            'sync_interval' => 900,
            'enabled' => true,
        ]);
        Http::swap(new Factory);
        Http::fake(function (Request $request) {
            if (str_contains($request->url(), 'offset=200')) {
                return Http::response([
                    'results' => [$this->netBoxDevice(11, 'edge-02', '10.10.10.2')],
                    'next' => null,
                ]);
            }

            return Http::response([
                'results' => [$this->netBoxDevice(10, 'edge-01', '10.10.10.1')],
                'next' => 'http://10.0.0.1/api/dcim/devices/?limit=200&offset=200',
            ]);
        });

        $result = app(InventorySynchronizer::class)->sync($source);
        $this->assertSame(['created' => 2, 'updated' => 0, 'disabled' => 0, 'linked' => 0, 'conflicts' => 0, 'filtered' => 0], $result);
        Http::assertSent(fn (Request $request): bool => $request->hasHeader('Authorization', 'Token netbox-secret'));
        $edge = Device::query()->where('external_id', '10')->firstOrFail();
        $edge->update(['oxidized_model' => 'junos', 'backup_interval' => 7200, 'approval_status' => DeviceApprovalStatus::Approved, 'enabled' => true, 'status' => DeviceStatus::Healthy]);

        $second = app(InventorySynchronizer::class)->sync($source->refresh());
        $this->assertSame(['created' => 0, 'updated' => 2, 'disabled' => 0, 'linked' => 0, 'conflicts' => 0, 'filtered' => 0], $second);
        $this->assertSame('junos', $edge->refresh()->oxidized_model);
        $this->assertSame(7200, $edge->backup_interval);
        $this->assertSame(DeviceStatus::Healthy, $edge->status);
        $this->assertDatabaseCount('devices', 2);
    }

    public function test_external_absence_disables_after_grace_and_never_deletes(): void
    {
        $source = InventorySource::query()->create([
            'type' => 'netbox',
            'name' => 'NetBox',
            'base_url' => 'http://10.0.0.2',
            'token' => 'secret',
            'settings' => ['grace_period' => 300],
            'sync_interval' => 900,
            'enabled' => true,
        ]);
        Http::swap(new Factory);
        Http::fake([
            '*' => Http::response([
                'results' => [$this->netBoxDevice(15, 'access-01', '10.20.0.1')],
                'next' => null,
            ]),
        ]);
        app(InventorySynchronizer::class)->sync($source);
        $device = Device::query()->firstOrFail();
        $device->update([
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
        ]);

        Http::swap(new Factory);
        Http::fake(['*' => Http::response(['results' => [], 'next' => null])]);
        app(InventorySynchronizer::class)->sync($source->refresh());
        $device = Device::query()->firstOrFail();
        $this->assertTrue($device->enabled);
        $device->update(['external_missing_since' => now()->subMinutes(10)]);

        $result = app(InventorySynchronizer::class)->sync($source->refresh());
        $this->assertSame(1, $result['disabled']);
        $this->assertFalse($device->refresh()->enabled);
        $this->assertSame(DeviceStatus::Disabled, $device->status);
        $this->assertDatabaseCount('devices', 1);
    }

    public function test_duplicate_ip_is_imported_disabled_for_manual_resolution(): void
    {
        Device::query()->create([
            'name' => 'manual-core',
            'ip_address' => '10.30.0.1',
            'oxidized_model' => 'ios',
        ]);
        $source = InventorySource::query()->create([
            'type' => 'netbox',
            'name' => 'NetBox',
            'base_url' => 'http://10.0.0.3',
            'token' => 'secret',
            'sync_interval' => 900,
            'enabled' => true,
        ]);
        Http::swap(new Factory);
        Http::fake(['*' => Http::response([
            'results' => [$this->netBoxDevice(20, 'duplicate-core', '10.30.0.1')],
            'next' => null,
        ])]);

        app(InventorySynchronizer::class)->sync($source);

        $duplicate = Device::query()->where('external_id', '20')->firstOrFail();
        $this->assertFalse($duplicate->enabled);
        $this->assertSame(DeviceStatus::Conflict, $duplicate->status);
        $this->assertNotNull($duplicate->conflict_reason);
    }

    /**
     * @return array<string, mixed>
     */
    private function netBoxDevice(int $id, string $name, string $ip): array
    {
        return [
            'id' => $id,
            'name' => $name,
            'primary_ip4' => ['address' => $ip.'/24'],
            'site' => ['name' => 'POP Central'],
            'device_type' => [
                'model' => 'Router X',
                'manufacturer' => ['name' => 'Vendor'],
            ],
            'status' => ['value' => 'active'],
            'tags' => [['name' => 'managed']],
        ];
    }
}
