<?php

namespace Tests\Feature\NetKeep;

use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Models\AuditEvent;
use App\Models\Device;
use App\Models\InventorySource;
use App\Models\User;
use App\Services\InventorySynchronizer;
use App\Services\OutboundUrlGuard;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Inertia\Testing\AssertableInertia;
use Mockery;
use Tests\TestCase;

class InventoryIntegrationSecurityTest extends TestCase
{
    use RefreshDatabase;

    public function test_linked_inventory_is_paginated_and_restricted_to_administrators(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $viewer = User::factory()->create(['role' => UserRole::Viewer]);
        $source = InventorySource::query()->create(['type' => 'netbox', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        for ($index = 0; $index < 30; $index++) {
            $device = Device::query()->create(['name' => sprintf('Device %02d', $index), 'ip_address' => '192.0.2.'.($index + 1), 'oxidized_model' => 'generic']);
            DB::table('inventory_source_links')->insert(['inventory_source_id' => $source->id, 'device_id' => $device->id, 'external_id' => (string) $index, 'matched_ip' => $device->ip_address]);
        }
        $this->actingAs($owner)->get('/integrations')->assertInertia(fn (AssertableInertia $page) => $page->where('inventorySources.data.0.linked_count', 30)->has('inventorySources.data.0.linked_devices', 5));
        $this->actingAs($owner)->get(route('integrations.inventory.links', $source).'?page=2')->assertOk()->assertJsonCount(5, 'data')->assertJsonPath('last_page', 2);
        $this->actingAs($viewer)->get(route('integrations.inventory.links', $source))->assertForbidden();
    }

    public function test_conflict_resolution_requires_admin_and_records_the_link(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $viewer = User::factory()->create(['role' => UserRole::Viewer]);
        $source = InventorySource::query()->create(['type' => 'librenms', 'name' => 'Source', 'base_url' => 'http://10.0.0.1', 'token' => 'secret', 'sync_interval' => 900, 'enabled' => true]);
        $primary = Device::query()->create(['name' => 'primary', 'ip_address' => '10.20.0.1', 'oxidized_model' => 'ios']);
        $conflict = Device::query()->create(['name' => 'duplicate', 'ip_address' => '10.20.0.1', 'oxidized_model' => 'generic', 'inventory_source_id' => $source->id, 'external_id' => '10', 'status' => DeviceStatus::Conflict]);
        $route = route('integrations.conflicts.resolve', $conflict);

        $this->actingAs($viewer)->post($route, ['primary_device_id' => $primary->id])->assertForbidden();
        $this->assertNull($conflict->refresh()->deleted_at);
        $this->actingAs($owner)->post($route, ['primary_device_id' => $primary->id])->assertRedirect()->assertSessionHas('success');
        $this->assertSoftDeleted($conflict);
        $this->assertDatabaseHas('inventory_source_links', ['device_id' => $primary->id, 'external_id' => '10']);
        $this->assertDatabaseHas('audit_events', ['action' => 'integration.conflict_resolved']);
    }

    public function test_owner_can_pause_and_update_a_source_without_replacing_its_token(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $source = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Inventory', 'base_url' => 'https://netbox.example.test',
            'token' => 'existing-secret', 'enabled' => true, 'sync_interval' => 900,
        ]);
        $guard = Mockery::mock(OutboundUrlGuard::class);
        $guard->shouldReceive('assertAllowed')->once()->with('https://netbox.example.test');
        $this->app->instance(OutboundUrlGuard::class, $guard);

        $this->actingAs($owner)->put(route('integrations.inventory.update', $source), [
            'name' => 'Updated inventory', 'base_url' => 'https://netbox.example.test',
            'token' => '', 'enabled' => false, 'sync_interval' => 1800,
            'filter_site' => ' POP Central ', 'filter_tag' => 'router', 'link_duplicates' => true,
        ])->assertRedirect()->assertSessionHasNoErrors();

        $this->assertSame('existing-secret', $source->refresh()->token);
        $this->assertFalse($source->enabled);
        $this->assertSame(1800, $source->sync_interval);
        $this->assertSame('POP Central', $source->settings['filter_site']);
        $this->assertSame('router', $source->settings['filter_tag']);
        $this->assertTrue($source->settings['link_duplicates']);
    }

    public function test_source_edit_rejects_unauthorized_users_and_can_rotate_the_token(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $source = InventorySource::query()->create([
            'type' => 'netbox', 'name' => 'Inventory', 'base_url' => 'https://netbox.example.test',
            'token' => 'old-secret', 'enabled' => true, 'sync_interval' => 900,
        ]);
        $data = [
            'name' => 'Inventory', 'base_url' => 'https://netbox.example.test',
            'token' => 'new-secret', 'enabled' => true, 'sync_interval' => 900,
        ];
        $this->put(route('integrations.inventory.update', $source), $data)->assertRedirect();
        $this->assertSame('old-secret', $source->refresh()->token);
        $guard = Mockery::mock(OutboundUrlGuard::class);
        $guard->shouldReceive('assertAllowed')->once()->with('https://netbox.example.test');
        $this->app->instance(OutboundUrlGuard::class, $guard);

        $this->actingAs($owner)->put(route('integrations.inventory.update', $source), $data)->assertRedirect();
        $this->assertSame('new-secret', $source->refresh()->token);
        $this->assertStringNotContainsString('new-secret', AuditEvent::query()->latest('id')->firstOrFail()->toJson());
    }

    public function test_manual_sync_keeps_external_failure_details_out_of_storage_audit_and_response(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $source = InventorySource::query()->create([
            'type' => 'netbox',
            'name' => 'NetBox Lab',
            'base_url' => 'https://netbox.example.test',
            'token' => 'test-integration-token',
            'enabled' => true,
            'sync_interval' => 900,
        ]);
        $marker = 'upstream-body-with-test-integration-token';
        $sync = Mockery::mock(InventorySynchronizer::class);
        $sync->shouldReceive('sync')->once()->with(Mockery::on(
            fn (InventorySource $candidate): bool => $candidate->is($source),
        ))->andThrow(new \RuntimeException($marker));
        $this->app->instance(InventorySynchronizer::class, $sync);

        $response = $this->actingAs($owner)
            ->from('/integrations')
            ->post(route('integrations.inventory.sync', $source));

        $response->assertRedirect('/integrations')
            ->assertSessionHas('error', __('netkeep.integrations.sync_failed'));
        $this->assertSame('inventory_sync_failed', $source->refresh()->last_error);
        $audit = AuditEvent::query()->where('action', 'integration.inventory_failed')->sole();
        $this->assertSame(['error_code' => 'inventory_sync_failed'], $audit->metadata);
        $this->assertStringNotContainsString($marker, $response->getContent());
        $this->assertStringNotContainsString('test-integration-token', $response->getContent());
    }

    public function test_integration_page_exposes_a_translated_generic_error_only(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        InventorySource::query()->create([
            'type' => 'librenms',
            'name' => 'LibreNMS Lab',
            'base_url' => 'https://librenms.example.test',
            'token' => 'test-integration-token',
            'enabled' => true,
            'sync_interval' => 900,
            'last_error' => 'upstream-body-with-test-integration-token',
        ]);

        $response = $this->actingAs($owner)->get('/integrations');

        $response->assertInertia(fn (AssertableInertia $page) => $page
            ->where('inventorySources.data.0.last_error', __('netkeep.integrations.sync_failed'))
            ->where('inventorySources.data.0.has_token', true),
        );
        $this->assertStringNotContainsString('test-integration-token', $response->getContent());
        $this->assertStringNotContainsString('upstream-body-with-test-integration-token', $response->getContent());
    }
}
