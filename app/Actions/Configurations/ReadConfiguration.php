<?php

namespace App\Actions\Configurations;

use App\Exceptions\GitRepositoryUnavailable;
use App\Models\Device;
use App\Services\AuditLogger;
use App\Services\GitHistory;

class ReadConfiguration
{
    public const REVISION = 'regex:/^(HEAD|[a-f0-9]{7,40})$/';

    public function __construct(private readonly AuditLogger $audit, private readonly GitHistory $history) {}

    /**
     * Returns the active device that owns an archived history, aborting when a deleted device has none.
     */
    public function historyOwner(Device $device): ?Device
    {
        if (! $device->trashed()) {
            return null;
        }

        $owner = $device->historyOwners()->first();
        abort_unless($owner !== null, 404);

        return $owner;
    }

    /**
     * @return array{revision: string, content: string}
     *
     * @throws GitRepositoryUnavailable
     */
    public function export(Device $device, ?string $revision): array
    {
        $this->historyOwner($device);
        $resolved = $revision ?? 'HEAD';
        if ($device->trashed() && $revision === null) {
            $resolved = $this->history->versions($device)[0]['hash'] ?? 'HEAD';
        }
        $content = $this->history->content($device, $resolved);
        $this->audit->record('configuration.exported', $device, ['revision' => $resolved]);

        return ['revision' => $resolved, 'content' => $content];
    }
}
