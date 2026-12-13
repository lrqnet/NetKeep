<?php

namespace Tests\Feature\NetKeep;

use App\Models\DeviceGroup;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ScaleTest extends TestCase
{
    use RefreshDatabase;

    public function test_device_ip_index_can_be_added_and_rolled_back_on_upgrade(): void
    {
        $migration = require database_path('migrations/2026_11_08_000003_index_active_device_ip.php');
        $this->assertTrue(Schema::hasIndex('devices', 'devices_ip_deleted_index'));
        $migration->down();
        $this->assertFalse(Schema::hasIndex('devices', 'devices_ip_deleted_index'));
        $migration->up();
        $this->assertTrue(Schema::hasIndex('devices', 'devices_ip_deleted_index'));
    }

    public function test_internal_catalog_serves_five_thousand_enabled_devices(): void
    {
        config(['netkeep.oxidized.token' => 'scale-token']);
        $now = now();
        $group = DeviceGroup::query()->create(['name' => 'scale', 'remove_secrets' => true]);

        // Reverse insertion order and give the first UUID a stale approval.
        collect(range(5000, 0))->chunk(50)->each(function ($numbers) use ($now, $group): void {
            DB::table('devices')->insert($numbers->map(function (int $number) use ($now, $group): array {
                $ip = '10.'.intdiv($number, 65025).'.'.intdiv($number % 65025, 255).'.'.($number % 255 ?: 1);
                $approval = [
                    'hostname' => null,
                    'ip_address' => $ip,
                    'port' => 22,
                    'transport' => 'ssh',
                    'credential_profile_id' => null,
                    'username_override' => null,
                    'password_override_set' => false,
                    'enable_secret_override_set' => false,
                    'oxidized_model' => 'ios',
                    'custom_model_id' => null,
                ];

                return [
                    'uuid' => sprintf('00000000-0000-4000-8000-%012d', $number),
                    'name' => sprintf('router-%05d', $number),
                    'device_group_id' => $group->id,
                    'ip_address' => $ip,
                    'port' => 22,
                    'transport' => 'ssh',
                    'oxidized_model' => 'ios',
                    'backup_interval' => 3600,
                    'timeout' => 20,
                    'enabled' => true,
                    'approval_status' => 'approved',
                    'approval_fingerprint' => $number === 0 ? null : hash('sha256', json_encode($approval, JSON_THROW_ON_ERROR)),
                    'status' => 'pending',
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            })->all());
        });

        $queries = 0;
        DB::listen(static function () use (&$queries): void {
            $queries++;
        });
        gc_collect_cycles();
        memory_reset_peak_usage();
        $baseline = memory_get_usage();
        $response = $this->withHeader('X-NetKeep-Token', 'scale-token')
            ->getJson('/internal/oxidized/nodes')
            ->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertHeader('X-Content-Type-Options', 'nosniff');

        // Measure the route before PHPUnit decodes the entire response.
        $this->assertLessThan(24 * 1024 * 1024, memory_get_peak_usage() - $baseline);
        $this->assertLessThan(64, $queries);
        $response
            ->assertJsonCount(5000)
            ->assertJsonPath('4999.remove_secret', 'true');
        $this->assertSame(
            array_map(static fn (int $n): string => sprintf('00000000-0000-4000-8000-%012d', $n), range(1, 5000)),
            array_column($response->json(), 'name'),
        );
    }
}
