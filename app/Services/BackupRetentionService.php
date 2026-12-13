<?php

namespace App\Services;

use App\Models\BackupArchive;
use App\Models\BackupDestination;
use App\Models\Organization;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;

class BackupRetentionService
{
    public function __construct(private readonly SafeHttpClient $http, private readonly GoogleDriveClient $googleDrive) {}

    public function prune(): int
    {
        $days = (int) (Organization::query()->first()?->settings['full_backup_retention_days'] ?? 0);
        if ($days <= 0) {
            return 0;
        }

        $protected = [];
        $deleted = 0;
        BackupArchive::query()
            ->with('destination')
            ->where('status', 'completed')
            ->where('completed_at', '<', now()->subDays($days))
            ->chunkById(100, function ($archives) use (&$deleted, &$protected): void {
                foreach ($archives as $archive) {
                    if (! $archive->destination || $archive->destination->is_system || ! $this->isArchivePath($archive->path)) {
                        continue;
                    }
                    $destination = $archive->destination;
                    if ($destination->minimum_copies > 0) {
                        $keep = $protected[$destination->id] ??= $this->protectedArchives($destination);
                        if (count($keep) < $destination->minimum_copies || isset($keep[$archive->path])) {
                            continue;
                        }
                    }
                    if ($archive->destination->type === 'local') {
                        $path = rtrim((string) config('netkeep.backup_path'), '/').'/'.$archive->path;
                        if (is_file($path) && ! File::delete($path)) {
                            throw new \RuntimeException('backup_retention_delete_failed');
                        }
                    } elseif ($archive->destination->type === 's3') {
                        $config = $archive->destination->config;
                        $diskConfig = [
                            'driver' => 's3',
                            'key' => $config['key'],
                            'secret' => $config['secret'],
                            'region' => $config['region'] ?? 'us-east-1',
                            'bucket' => $config['bucket'],
                            'endpoint' => $config['endpoint'] ?? null,
                            'use_path_style_endpoint' => $config['path_style'] ?? true,
                            'throw' => true,
                        ];
                        if (filled($config['endpoint'] ?? null)) {
                            $diskConfig['http'] = $this->http->options((string) $config['endpoint']);
                        }
                        Storage::build($diskConfig)->delete((string) $archive->path);
                    } elseif ($archive->destination->type === 'google_drive' && str_starts_with((string) $archive->path, 'netkeep/google-drive/')) {
                        $this->googleDrive->delete($archive->destination->config, substr((string) $archive->path, strlen('netkeep/google-drive/')));
                    } else {
                        continue;
                    }
                    $archive->delete();
                    $deleted++;
                }
            });

        return $deleted;
    }

    private function isArchivePath(?string $path): bool
    {
        return $path !== null && str_starts_with($path, 'netkeep/') && ! str_contains($path, '..') && ! str_contains($path, '\\');
    }

    /** @return array<string, true> */
    private function protectedArchives(BackupDestination $destination): array
    {
        $protected = [];
        $archives = BackupArchive::query()
            ->where('backup_destination_id', $destination->id)
            ->where('status', 'completed')
            ->whereNotNull('completed_at')
            ->whereNotNull('checksum')
            ->where('size', '>', 0)
            ->orderByDesc('completed_at')->orderByDesc('id')
            ->lazy(100);

        foreach ($archives as $archive) {
            if (! $this->isArchivePath($archive->path) || $archive->sha256() === null || isset($protected[$archive->path])) {
                continue;
            }
            if ($destination->type === 'local') {
                $path = rtrim((string) config('netkeep.backup_path'), '/').'/'.$archive->path;
                if (! is_file($path) || is_link($path) || hash_file('sha256', $path) !== $archive->sha256()) {
                    continue;
                }
            }
            $protected[(string) $archive->path] = true;
            if (count($protected) >= $destination->minimum_copies) {
                break;
            }
        }

        return $protected;
    }
}
