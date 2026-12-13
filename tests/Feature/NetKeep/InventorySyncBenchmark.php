<?php

namespace Tests\Feature\NetKeep;

use App\Models\InventorySource;
use App\Services\InventorySynchronizer;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\RequiresEnvironmentVariable;
use Tests\TestCase;

// Run explicitly against a fresh, disposable cluster. Each sync commits its own transaction.
#[RequiresEnvironmentVariable('NETKEEP_INVENTORY_BENCHMARK', '1')]
class InventorySyncBenchmark extends TestCase
{
    protected bool $withCompletedSetup = false;

    private const ROWS = 201;

    private const REPETITIONS = 20;

    public function test_repeated_netbox_sync(): void
    {
        $this->assertTrue(app()->environment('testing'));
        $this->assertSame('pgsql', config('database.default'));
        $this->assertEmpty(config('database.connections.pgsql.url'));
        $this->assertStringStartsWith('/', config('database.connections.pgsql.host'));
        $this->assertSame('', DB::scalar("select current_setting('listen_addresses')"));
        $this->assertSame(0, DB::scalar('select count(*) from pg_tables where schemaname = current_schema()'));
        $this->artisan('migrate')->assertSuccessful();
        $this->assertSame(0, DB::transactionLevel());
        config(['cache.default' => 'array', 'netkeep.restore_inbox' => $this->fixtureDirectory()]);

        $source = InventorySource::query()->create([
            'name' => 'Synthetic NetBox', 'type' => 'netbox', 'base_url' => 'https://192.0.2.250',
            'token' => 'fixture', 'enabled' => true, 'sync_interval' => 900,
        ]);
        $sync = app(InventorySynchronizer::class);
        $queries = 0;
        DB::listen(static function () use (&$queries): void {
            $queries++;
        });
        $models = array_fill(1, self::ROWS, 'revision-0');
        $identities = null;
        $samples = [];

        for ($round = 0; $round <= self::REPETITIONS; $round++) {
            $changes = $round === 0 ? 0 : [0, 2, 10, 20][($round - 1) % 4];
            for ($i = 0; $i < $changes; $i++) {
                // Include the last record so changes span both pages.
                $models[$i === 0 ? self::ROWS : $i] = 'revision-'.$round;
            }
            $this->fakePages($source, $models);
            gc_collect_cycles();
            memory_reset_peak_usage();
            $baseline = memory_get_usage();
            $queries = 0;
            $metrics = [];
            $result = $sync->sync($source, static function (array $reported) use (&$metrics): void {
                $metrics = $reported;
            });
            $sample = ['round' => $round, 'created' => $result['created'], 'changed' => $changes] + $metrics + [
                'queries' => $queries,
                'peak_php_bytes' => memory_get_peak_usage(true),
                'extra_used_bytes' => memory_get_peak_usage() - $baseline,
            ];

            Http::assertSentCount(2);
            $this->assertSame(self::ROWS, $metrics['records']);
            $this->assertSame($round === 0 ? self::ROWS : 0, $result['created']);
            $this->assertSame(0, $result['conflicts']);
            $rows = DB::table('devices')->where('inventory_source_id', $source->id)
                ->orderBy('id')->get(['external_id', 'uuid', 'hardware_model']);
            $this->assertSame($models, $rows->pluck('hardware_model', 'external_id')->all());
            $identities ??= $rows->pluck('uuid', 'external_id')->all();
            $this->assertSame($identities, $rows->pluck('uuid', 'external_id')->all());
            $samples[] = $sample;
            fwrite(STDERR, json_encode($sample, JSON_THROW_ON_ERROR).PHP_EOL);
        }

        $first = array_shift($samples);
        $summary = [];
        foreach (['lock_ms', 'fetch_ms', 'apply_ms', 'queries', 'peak_php_bytes', 'extra_used_bytes'] as $field) {
            $values = array_column($samples, $field);
            sort($values, SORT_NUMERIC);
            $summary[$field] = [
                'first' => $first[$field],
                'min' => min($values),
                'p50' => $values[(int) ceil(0.50 * count($values)) - 1],
                'p95' => $values[(int) ceil(0.95 * count($values)) - 1],
                'max' => max($values),
            ];
        }
        fwrite(STDERR, json_encode(['repetitions' => count($samples), 'summary' => $summary], JSON_THROW_ON_ERROR).PHP_EOL);
    }

    /** @param array<int, string> $models */
    private function fakePages(InventorySource $source, array $models): void
    {
        Http::swap(new Factory);
        Http::preventStrayRequests();
        $sequence = Http::fakeSequence($source->base_url.'/*');
        foreach (array_chunk($models, 200, true) as $page => $items) {
            $sequence->pushResponse(static function () use ($items, $page, $source) {
                $entries = [];
                foreach ($items as $id => $model) {
                    $entries[] = [
                        'id' => $id, 'name' => 'device-'.$id, 'status' => ['value' => 'active'],
                        'primary_ip4' => ['address' => "192.0.2.{$id}/24"],
                        'device_type' => ['model' => $model],
                    ];
                }

                return Http::response([
                    'count' => self::ROWS, 'results' => $entries,
                    'next' => $page === 0 ? $source->base_url.'/api/dcim/devices/?offset=200' : null,
                ]);
            });
        }
    }
}
