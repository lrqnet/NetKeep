<?php

namespace Tests\Feature\NetKeep;

use App\Services\UpdaterHeartbeatService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class UpdaterHeartbeatTest extends TestCase
{
    protected bool $withCompletedSetup = false;

    private const OFFLINE = ['online' => false, 'checked_at' => null];

    private const NOW = '2026-12-12T12:00:00Z';

    private string $path;

    private UpdaterHeartbeatService $heartbeat;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(Carbon::parse(self::NOW));
        $directory = $this->fixtureDirectory();
        config(['netkeep.updates.exchange_path' => $directory]);
        $this->path = $directory.'/heartbeat.json';
        $this->heartbeat = app(UpdaterHeartbeatService::class);
    }

    /** @return iterable<string, array{string, bool}> */
    public static function timestamps(): iterable
    {
        yield 'oldest allowed' => ['2026-12-12T11:58:00Z', true];
        yield 'old by a nanosecond' => ['2026-12-12T11:57:59.999999999Z', false];
        yield 'future tolerance' => ['2026-12-12T12:00:30Z', true];
        yield 'future by a nanosecond' => ['2026-12-12T12:00:30.000000001Z', false];
        yield 'offset and fraction' => ['2026-12-12T09:00:00.3-03:00', true];
        yield 'positive offset' => ['2026-12-12T14:00:00+02:00', true];
        yield 'invalid date normalized to today' => ['2026-11-42T12:00:00Z', false];
        yield 'invalid time normalized to now' => ['2026-12-12T11:59:60Z', false];
        yield 'invalid offset' => ['2026-12-13T12:00:00+24:00', false];
        yield 'no zone' => ['2026-12-12T12:00:00', false];
        yield 'relative time' => ['now', false];
        yield 'trailing newline' => [self::NOW."\n", false];
    }

    #[DataProvider('timestamps')]
    public function test_only_recent_rfc3339_values_are_online(string $timestamp, bool $online): void
    {
        file_put_contents($this->path, json_encode([
            'checked_at' => $timestamp, 'instance' => 'updater-1.lab',
        ], JSON_THROW_ON_ERROR));
        $expected = $online ? ['online' => true, 'checked_at' => $timestamp] : self::OFFLINE;
        $this->assertSame($expected, $this->heartbeat->status());
    }

    public function test_the_legacy_format_and_exact_size_limit_remain_supported(): void
    {
        $legacy = json_encode(['checked_at' => self::NOW], JSON_THROW_ON_ERROR)."\n";
        file_put_contents($this->path, str_pad($legacy, 4096));
        chmod($this->path, 0660);
        $this->assertSame(['online' => true, 'checked_at' => self::NOW], $this->heartbeat->status());
        file_put_contents($this->path, ' ', FILE_APPEND);
        $this->assertOffline();
    }

    public function test_invalid_instances_and_malformed_payloads_do_not_expose_file_contents(): void
    {
        $valid = ['checked_at' => self::NOW];
        foreach ([null, [], 1, '', '../private', 'bad name', "a\nb", str_repeat('a', 65)] as $instance) {
            file_put_contents($this->path, json_encode($valid + ['instance' => $instance], JSON_THROW_ON_ERROR));
            $this->assertOffline();
        }
        foreach (['', 'null', '{', '[]', '{"checked_at":1}', json_encode($valid).'{}', json_encode($valid + ['extra' => 1])] as $data) {
            file_put_contents($this->path, $data);
            $this->assertOffline();
        }
    }

    public function test_missing_files_directories_links_and_world_writable_files_are_rejected(): void
    {
        $this->assertOffline();
        mkdir($this->path);
        $this->assertOffline();
        rmdir($this->path);
        $target = $this->path.'.fixture';
        file_put_contents($target, json_encode(['checked_at' => self::NOW], JSON_THROW_ON_ERROR));
        symlink($target, $this->path);
        $this->assertOffline();
        unlink($this->path);
        link($target, $this->path);
        $this->assertOffline();
        unlink($target);
        chmod($this->path, 0666);
        $this->assertOffline();
    }

    private function assertOffline(): void
    {
        $this->assertSame(self::OFFLINE, $this->heartbeat->status());
    }
}
