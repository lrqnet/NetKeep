<?php

namespace App\Services;

use DateTimeImmutable;
use Illuminate\Support\Facades\File;
use RuntimeException;

/**
 * @phpstan-type Report array{status: 'passed'|'failed', checked_at: string, git_ok: bool, database_ok: bool, duration_seconds: int, data_age_seconds: int|null}
 */
class RestoreDrillReport
{
    /** @return Report|null */
    public function latest(): ?array
    {
        $path = $this->path();
        if (! is_file($path) || is_link($path)) {
            return null;
        }

        $data = @file_get_contents($path, false, null, 0, 1025);

        return is_string($data) ? $this->parse($data) : null;
    }

    public function import(string $data): void
    {
        $report = $this->parse($data);
        if ($report === null) {
            throw new RuntimeException('restore_drill_invalid');
        }

        $directory = dirname($this->path());
        File::ensureDirectoryExists($directory, 0700);
        $lock = fopen($this->path().'.lock', 'c');
        if ($lock === false) {
            throw new RuntimeException('restore_drill_write_failed');
        }
        try {
            if (! flock($lock, LOCK_EX)) {
                throw new RuntimeException('restore_drill_write_failed');
            }
            if (($this->latest()['checked_at'] ?? '') > $report['checked_at']) {
                throw new RuntimeException('restore_drill_outdated');
            }
            File::replace($this->path(), json_encode($report, JSON_THROW_ON_ERROR), 0600);
            if ($this->latest() !== $report) {
                throw new RuntimeException('restore_drill_write_failed');
            }
        } finally {
            fclose($lock);
        }
    }

    /** @return Report|null */
    private function parse(string $data): ?array
    {
        if (strlen($data) > 1024) {
            return null;
        }
        $report = json_decode($data, true, 4);
        if (! is_array($report) || count($report) !== 6
            || ! is_string($report['checked_at'] ?? null)
            || ! preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D', $report['checked_at'])
            || ! is_bool($report['database_ok'] ?? null) || ! is_bool($report['git_ok'] ?? null)
            || ! is_int($report['duration_seconds'] ?? null) || $report['duration_seconds'] < 0 || $report['duration_seconds'] > 86400
            || ! array_key_exists('data_age_seconds', $report)
            || ($report['data_age_seconds'] !== null
                && (! is_int($report['data_age_seconds']) || $report['data_age_seconds'] < 0 || $report['data_age_seconds'] > time()))) {
            return null;
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s\Z', $report['checked_at'], new \DateTimeZone('UTC'));
        $passed = $report['git_ok'] && $report['database_ok'] && $report['data_age_seconds'] !== null;
        $status = $passed ? 'passed' : 'failed';
        if (($report['status'] ?? null) !== $status || ! $date
            || $date->format('Y-m-d\TH:i:s\Z') !== $report['checked_at'] || $date->getTimestamp() > time() + 300) {
            return null;
        }

        return [
            'status' => $status,
            'checked_at' => $report['checked_at'],
            'git_ok' => $report['git_ok'],
            'database_ok' => $report['database_ok'],
            'duration_seconds' => $report['duration_seconds'],
            'data_age_seconds' => $report['data_age_seconds'],
        ];
    }

    private function path(): string
    {
        return storage_path('app/private/restore-drill.json');
    }
}
