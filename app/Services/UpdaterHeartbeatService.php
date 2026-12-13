<?php

namespace App\Services;

use DateTimeImmutable;

class UpdaterHeartbeatService
{
    private const OFFLINE = ['online' => false, 'checked_at' => null];

    private const MAX_BYTES = 4096;

    public function __construct(private readonly UpdateExchangeService $exchange) {}

    /** @return array{online:bool,checked_at:?string} */
    public function status(): array
    {
        $data = $this->readHeartbeat();
        $payload = $data === null ? null : json_decode($data, true, 3);
        if (! is_array($payload) || ! is_string($payload['checked_at'] ?? null)
            || array_diff_key($payload, ['checked_at' => true, 'instance' => true]) !== []) {
            return self::OFFLINE;
        }

        // Updater 1.0.13 omitted the instance. Only the updater itself can match its own hostname.
        if (array_key_exists('instance', $payload) && (! is_string($payload['instance'])
            || strlen($payload['instance']) > 64
            || ! preg_match('/^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?)*$/iD', $payload['instance']))) {
            return self::OFFLINE;
        }

        $checkedAt = $payload['checked_at'];
        if (! preg_match('/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/D', $checkedAt, $parts)) {
            return self::OFFLINE;
        }
        $time = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:sP', $parts[1].$parts[3]);
        if (! $time || DateTimeImmutable::getLastErrors() !== false) {
            return self::OFFLINE;
        }
        $now = now();
        $deltaNs = ($time->getTimestamp() - $now->getTimestamp()) * 1_000_000_000
            + (int) str_pad($parts[2], 9, '0') - (int) $now->format('u') * 1000;
        if ($deltaNs < -120_000_000_000 || $deltaNs > 30_000_000_000) {
            return self::OFFLINE;
        }

        return ['online' => true, 'checked_at' => $checkedAt];
    }

    private function readHeartbeat(): ?string
    {
        $root = $this->exchange->path();
        $path = $root.'/heartbeat.json';
        clearstatcache(true, $path);
        if ($root === '' || is_link($root)) {
            return null;
        }
        $stat = @lstat($path);
        if (! $stat || ($stat['mode'] & 0170000) !== 0100000 || ($stat['mode'] & 0002) !== 0
            || $stat['nlink'] !== 1 || $stat['size'] < 1 || $stat['size'] > self::MAX_BYTES) {
            return null;
        }
        $file = @fopen($path, 'rb');
        if ($file === false) {
            return null;
        }
        try {
            $opened = fstat($file);
            if (! $opened || $opened['dev'] !== $stat['dev'] || $opened['ino'] !== $stat['ino']) {
                return null;
            }
            $data = @stream_get_contents($file, self::MAX_BYTES + 1);

            return is_string($data) && strlen($data) === $stat['size'] ? $data : null;
        } finally {
            fclose($file);
        }
    }
}
