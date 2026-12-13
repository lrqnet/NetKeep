<?php

namespace Tests\Feature\NetKeep;

use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\UserRole;
use App\Models\BackupRun;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\Site;
use App\Models\User;
use App\Services\CollectionCoverage;
use App\Services\CollectionDeadline;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Inertia\Testing\AssertableInertia;
use Tests\TestCase;

class CollectionCoverageTest extends TestCase
{
    use RefreshDatabase;

    private int $counter = 0;

    /** @param array<string, mixed> $fields */
    private function device(array $fields = []): Device
    {
        $number = ++$this->counter;

        return Device::query()->create($fields + [
            'name' => 'node-'.$number,
            'ip_address' => '192.0.2.'.$number,
            'oxidized_model' => 'ios',
            'enabled' => true,
            'approval_status' => DeviceApprovalStatus::Approved,
            'status' => DeviceStatus::Healthy,
            'backup_interval' => 600,
            'timeout' => 20,
            'last_backup_at' => now()->subMinute(),
        ])->refresh();
    }

    public function test_aggregate_deadlines_match_the_scheduler_and_do_not_mask_failed_attempts(): void
    {
        $this->freezeSecond();
        $deadline = app(CollectionDeadline::class);
        $fixtures = [
            ['last_backup_at' => null, 'approved_at' => now()->subMinute()],
            ['last_backup_at' => null, 'created_at' => now()->subHour()],
            ['approved_at' => now(), 'last_backup_at' => now()->subHour()],
            ['last_backup_at' => now()->subSeconds(720)],
            ['last_backup_at' => now()->subSeconds(800), 'next_collection_at' => now()->addHour()],
            ['last_backup_at' => now()->subSeconds(720), 'next_collection_at' => now()->subSeconds(120)],
            ['last_backup_at' => now()->subSeconds(720), 'next_collection_at' => now()->subDay()],
        ];
        $expected = [];
        foreach ($fixtures as $fields) {
            $device = $this->device($fields);
            if ($deadline->dueAt($device)?->isPast()) {
                $expected[] = $device->id;
            }
        }
        $this->assertCount(3, $expected);
        $coverage = app(CollectionCoverage::class);
        $query = Device::query();
        $coverage->filter($query, 'overdue');
        $this->assertSame($expected, $query->orderBy('id')->pluck('id')->all());
        $this->assertSame(3, $coverage->report()['stats']['overdue']);
    }

    public function test_metrics_use_scheduled_observations_and_exclude_other_devices_and_triggers(): void
    {
        $this->freezeSecond();
        $site = Site::query()->create(['name' => 'West']);
        $device = $this->device(['site_id' => $site->id]);
        $this->device(['site_id' => $site->id, 'last_backup_at' => null, 'approved_at' => now()]);
        $this->device(['enabled' => false]);
        $this->device(['approval_status' => DeviceApprovalStatus::Pending]);
        $this->device()->delete();
        $this->device(['last_backup_at' => now()->subDays(2), 'status' => DeviceStatus::Failing]);
        for ($i = 1; $i <= 20; $i++) {
            CollectionRun::query()->create([
                'device_id' => $device->id,
                'trigger' => 'scheduled',
                'status' => $i === 1 ? 'failed' : 'succeeded',
                'scheduled_for' => now()->subSeconds(300 + ($i === 20 ? 200 : $i)),
                'started_at' => now()->subSeconds(300),
                'finished_at' => now()->subSeconds(290),
            ]);
        }
        foreach (['manual', 'diagnostic', 'retry', 'scheduled'] as $trigger) {
            $time = $trigger === 'scheduled' ? now()->subDays(2) : now()->subHour();
            CollectionRun::query()->create([
                'device_id' => $device->id, 'trigger' => $trigger, 'status' => 'failed',
                'scheduled_for' => $time, 'started_at' => $time->copy()->addSeconds(10),
                'finished_at' => $time->copy()->addSeconds(30),
            ]);
        }
        CollectionRun::query()->create([
            'device_id' => $device->id, 'trigger' => 'scheduled', 'status' => 'queued',
            'scheduled_for' => now()->subSeconds(87),
        ]);
        $report = app(CollectionCoverage::class)->report();
        $this->assertSame(['total' => 3, 'healthy' => 2, 'failing' => 1, 'overdue' => 1], $report['stats']);
        $this->assertSame(2, $report['capacity']['maxSiteCount']);
        $this->assertSame(87, $report['capacity']['oldestWait']);
        $this->assertSame(1, $report['capacity']['queued']);
        $this->assertSame(20, $report['capacity']['samples']);
        $this->assertNull($report['sites'][0]['waitP95']);
        $this->assertSame(1, $report['sites'][0]['stale']);
        $west = $report['sites'][1];
        $this->assertSame('West', $west['siteName']);
        $this->assertSame(1, $west['never']);
        $this->assertSame(19, $west['waitP95']);
        $this->assertSame(10, $west['durationP95']);
        $this->assertSame(90.0, $west['onTimePercent']);
    }

    public function test_filtered_inventory_matches_site_counts_without_revealing_private_fields_to_viewers(): void
    {
        $site = Site::query()->create(['name' => 'North']);
        $device = $this->device(['site_id' => $site->id, 'hostname' => 'internal.invalid', 'username_override' => 'hidden']);
        $this->device(['site_id' => $site->id]);
        $this->device(['last_backup_at' => null]);
        foreach ([true, true, false] as $changed) {
            BackupRun::query()->create([
                'device_id' => $device->id, 'status' => 'success', 'changed' => $changed,
                'started_at' => now()->subMinute(), 'finished_at' => now(),
            ]);
        }
        $this->actingAs(User::factory()->create(['role' => UserRole::Viewer]));
        $this->get('/dashboard')->assertOk()->assertInertia(fn (AssertableInertia $page) => $page
            ->where('stats.total', 3)->missing('recentDevices.0.ip_address')
            ->has('coverage.sites', 2)->where('coverage.capacity.deviceCount', 3));
        $this->get("/devices?coverage=changed&site={$site->id}&search=node")->assertOk()
            ->assertInertia(fn (AssertableInertia $page) => $page->where('devices.total', 1)
                ->where('devices.data.0.id', $device->id)
                ->missing('devices.data.0.ip_address')->missing('devices.data.0.hostname')
                ->missing('devices.data.0.username_override')->missing('devices.data.0.approved_resolved_addresses')
                ->missing('options.credentials'));
        $this->get('/devices?site=none&coverage=never')->assertInertia(fn (AssertableInertia $page) => $page->where('devices.total', 1));
        $this->get('/devices?search=192.0.2.1')->assertInertia(fn (AssertableInertia $page) => $page->where('devices.total', 0));
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]));
        $this->get('/devices?search=192.0.2.1')->assertInertia(fn (AssertableInertia $page) => $page->where('devices.total', 1)
            ->where('devices.data.0.ip_address', '192.0.2.1'));
        $this->get('/system')->assertOk()->assertInertia(fn (AssertableInertia $page) => $page->where('collectionCapacity.deviceCount', 3));
    }

    public function test_reporting_uses_a_fixed_number_of_queries_and_no_data_does_not_mean_success(): void
    {
        foreach (range(1, 8) as $index) {
            $this->device(['site_id' => Site::query()->create(['name' => 'site-'.$index])->id]);
        }
        DB::enableQueryLog();
        $report = app(CollectionCoverage::class)->report();
        $this->assertLessThanOrEqual(3, count(DB::getQueryLog()));
        $this->assertNull($report['capacity']['onTimePercent']);
        $this->assertNull($report['capacity']['durationP95']);
        $this->assertCount(8, $report['sites']);
    }
}
