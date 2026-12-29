<?php

namespace App\Actions\Devices;

use App\Enums\CollectionTrigger;
use App\Jobs\DispatchCollections;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CollectionRequestService;

class RequestCollection
{
    public function __construct(
        private readonly CollectionRequestService $collections,
        private readonly AuditLogger $audit,
    ) {}

    public function handle(Device $device, User $requester, bool $force = false): CollectionRun
    {
        $run = $this->collections->request($device, CollectionTrigger::Manual, $requester, $force);
        $this->audit->record('device.collection_requested', $device, [
            'collection_run_uuid' => $run->uuid,
            'force' => $force,
        ]);
        DispatchCollections::dispatch();

        return $run;
    }
}
