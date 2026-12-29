<?php

namespace App\Http\Controllers;

use App\Actions\Admin\CreateSource;
use App\Actions\Admin\ResolveConflict;
use App\Actions\Admin\SyncSource;
use App\Actions\Admin\UpdateSource;
use App\Enums\DeviceStatus;
use App\Exceptions\ActionFailed;
use App\Models\Device;
use App\Models\InventorySource;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Inertia\Response;

class IntegrationController extends Controller
{
    public function index(): Response
    {
        $sources = InventorySource::query()->orderBy('name')->paginate(25, ['*'], 'sources_page')->withQueryString();
        $rankedLinks = DB::table('inventory_source_links')->join('devices', 'devices.id', '=', 'inventory_source_links.device_id')
            ->whereNull('devices.deleted_at')->whereIn('inventory_source_links.inventory_source_id', $sources->getCollection()->pluck('id'))
            ->select('devices.id', 'devices.name', 'inventory_source_links.matched_ip', 'inventory_source_links.inventory_source_id')
            ->selectRaw('ROW_NUMBER() OVER (PARTITION BY inventory_source_links.inventory_source_id ORDER BY devices.name, devices.id) AS row_number')
            ->selectRaw('COUNT(*) OVER (PARTITION BY inventory_source_links.inventory_source_id) AS link_count');
        $links = DB::query()->fromSub($rankedLinks, 'ranked_links')->where('row_number', '<=', 5)->orderBy('row_number')->get()->groupBy('inventory_source_id');
        $conflicts = Device::query()->with('inventorySource:id,name')->where('status', DeviceStatus::Conflict->value)
            ->whereNotNull('inventory_source_id')->orderBy('name')->paginate(25, ['*'], 'conflicts_page')->withQueryString();
        $candidates = Device::query()->whereIn('ip_address', $conflicts->getCollection()->pluck('ip_address')->unique())
            ->where('status', '!=', DeviceStatus::Conflict->value)->get(['id', 'name', 'ip_address', 'inventory_source_id'])->groupBy('ip_address');

        return Inertia::render('integrations/index', [
            'inventorySources' => $sources->through(fn (InventorySource $source): array => [
                'id' => $source->id,
                'type' => $source->type,
                'name' => $source->name,
                'base_url' => $source->base_url,
                'enabled' => $source->enabled,
                'sync_interval' => $source->sync_interval,
                'last_synced_at' => $source->last_synced_at,
                'last_error' => $source->last_error === null
                    ? null
                    : __('netkeep.integrations.sync_failed'),
                'has_token' => filled($source->token),
                'filter_site' => $source->settings['filter_site'] ?? '',
                'filter_tag' => $source->settings['filter_tag'] ?? '',
                'link_duplicates' => (bool) ($source->settings['link_duplicates'] ?? false),
                'linked_devices' => ($links->get($source->id) ?? collect())->map(fn ($link): array => ['id' => $link->id, 'name' => $link->name, 'matched_ip' => $link->matched_ip])->values(),
                'linked_count' => (int) ($links->get($source->id)?->first()->link_count ?? 0),
            ]),
            'inventoryConflicts' => $conflicts->through(fn (Device $device): array => [
                'id' => $device->id, 'name' => $device->name, 'ip_address' => $device->ip_address,
                'source_name' => $device->inventorySource?->name,
                'candidates' => ($candidates->get($device->ip_address) ?? collect())
                    ->filter(fn (Device $candidate): bool => $candidate->inventory_source_id !== $device->inventory_source_id)
                    ->map(fn (Device $candidate): array => ['id' => $candidate->id, 'name' => $candidate->name])->values(),
            ]),
        ]);
    }

    public function inventoryLinks(InventorySource $source): JsonResponse
    {
        $links = DB::table('inventory_source_links')->join('devices', 'devices.id', '=', 'inventory_source_links.device_id')
            ->where('inventory_source_links.inventory_source_id', $source->id)->whereNull('devices.deleted_at')
            ->orderBy('devices.name')->orderBy('devices.id')
            ->paginate(25, ['devices.id', 'devices.name', 'inventory_source_links.matched_ip']);

        return response()->json(['data' => $links->items(), 'current_page' => $links->currentPage(), 'last_page' => $links->lastPage()])
            ->header('Cache-Control', 'no-store, private');
    }

    public function resolveInventoryConflict(Request $request, Device $device, ResolveConflict $action): RedirectResponse
    {
        try {
            $action->handle($request, $device);
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.integrations.conflict_resolved'));
    }

    public function storeInventory(Request $request, CreateSource $action): RedirectResponse
    {
        $action->handle($request);

        return back()->with('success', __('netkeep.integrations.inventory_created'));
    }

    public function syncInventory(InventorySource $source, SyncSource $action): RedirectResponse
    {
        try {
            $result = $action->handle($source);
        } catch (ActionFailed $failure) {
            if ($failure->problemCode === 'sync_busy') {
                return back()->with('warning', $failure->getMessage());
            }

            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.integrations.sync_completed', $result));
    }

    public function updateInventory(Request $request, InventorySource $source, UpdateSource $action): RedirectResponse
    {
        $action->handle($request, $source);

        return back()->with('success', __('netkeep.integrations.inventory_updated'));
    }
}
