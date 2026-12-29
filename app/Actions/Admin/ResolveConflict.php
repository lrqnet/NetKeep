<?php

namespace App\Actions\Admin;

use App\Exceptions\ActionFailed;
use App\Models\Device;
use App\Services\AuditLogger;
use App\Services\InventorySynchronizer;
use Illuminate\Http\Request;

class ResolveConflict
{
    public function __construct(private readonly InventorySynchronizer $sync, private readonly AuditLogger $audit) {}

    public function handle(Request $request, Device $device): void
    {
        $data = $request->validate(['primary_device_id' => ['required', 'integer', 'exists:devices,id']]);
        $primary = Device::query()->findOrFail((int) $data['primary_device_id']);
        try {
            $this->sync->resolveConflict($device, $primary);
        } catch (\DomainException|\RuntimeException) {
            throw new ActionFailed(__('netkeep.integrations.conflict_unresolved'), 422, 'action_failed', true);
        }
        $this->audit->record('integration.conflict_resolved', $primary, ['archived_device_id' => $device->id]);
    }
}
