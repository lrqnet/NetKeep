<?php

namespace App\Actions\Admin;

use App\Exceptions\ActionFailed;
use App\Exceptions\InventorySyncBusy;
use App\Models\InventorySource;
use App\Services\AuditLogger;
use App\Services\InventorySynchronizer;

class SyncSource
{
    public function __construct(private readonly InventorySynchronizer $sync, private readonly AuditLogger $audit) {}

    /** @return array<string, int> */
    public function handle(InventorySource $source): array
    {
        try {
            $result = $this->sync->sync($source);
            $this->audit->record('integration.inventory_synced', $source, $result);

            return $result;
        } catch (InventorySyncBusy $busy) {
            $this->audit->record('integration.inventory_deferred', $source, ['reason' => $busy->getMessage()]);

            throw new ActionFailed(__($busy->restoring ? 'netkeep.integrations.sync_restoring' : 'netkeep.integrations.sync_deferred'), 409, 'sync_busy', true);
        } catch (\Throwable) {
            $source->update(['last_error' => 'inventory_sync_failed']);
            $this->audit->record('integration.inventory_failed', $source, ['error_code' => 'inventory_sync_failed']);

            throw new ActionFailed(__('netkeep.integrations.sync_failed'), 422, 'action_failed', true);
        }
    }
}
