<?php

namespace App\Http\Controllers;

use App\Enums\DeviceStatus;
use App\Exceptions\InventorySyncBusy;
use App\Models\Device;
use App\Models\InventorySource;
use App\Services\AuditLogger;
use App\Services\InventorySynchronizer;
use App\Services\OutboundUrlGuard;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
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

    public function resolveInventoryConflict(Request $request, Device $device, InventorySynchronizer $sync, AuditLogger $audit): RedirectResponse
    {
        $data = $request->validate(['primary_device_id' => ['required', 'integer', 'exists:devices,id']]);
        $primary = Device::query()->findOrFail((int) $data['primary_device_id']);
        try {
            $sync->resolveConflict($device, $primary);
        } catch (\DomainException|\RuntimeException) {
            return back()->with('error', __('netkeep.integrations.conflict_unresolved'));
        }
        $audit->record('integration.conflict_resolved', $primary, ['archived_device_id' => $device->id]);

        return back()->with('success', __('netkeep.integrations.conflict_resolved'));
    }

    public function storeInventory(Request $request, AuditLogger $audit, OutboundUrlGuard $urls): RedirectResponse
    {
        $data = $request->validate([
            'type' => ['required', Rule::in(['librenms', 'netbox'])],
            'name' => ['required', 'string', 'max:120'],
            'base_url' => ['required', 'url:http,https', 'max:1000', function (string $attribute, mixed $value, \Closure $fail): void {
                if (parse_url((string) $value, PHP_URL_USER) || parse_url((string) $value, PHP_URL_PASS)) {
                    $fail(__('netkeep.integrations.url_credentials'));
                }
            }],
            'token' => ['required', 'string', 'max:10000'],
            'sync_interval' => ['required', 'integer', 'between:300,86400'],
            'enabled' => ['boolean'],
            'grace_period' => ['nullable', 'integer', 'between:300,2592000'],
            'filter_site' => ['nullable', 'string', 'max:255'],
            'filter_tag' => ['nullable', 'string', 'max:255'],
            'link_duplicates' => ['nullable', 'boolean'],
        ]);
        $urls->assertAllowed($data['base_url']);
        $data['settings'] = ['grace_period' => (int) ($data['grace_period'] ?? 86400), 'filter_site' => trim($data['filter_site'] ?? ''), 'filter_tag' => trim($data['filter_tag'] ?? ''), 'link_duplicates' => (bool) ($data['link_duplicates'] ?? false)];
        unset($data['grace_period'], $data['filter_site'], $data['filter_tag'], $data['link_duplicates']);
        $source = InventorySource::query()->create($data);
        $audit->record('integration.inventory_created', $source, ['type' => $source->type, 'base_url' => $source->base_url]);

        return back()->with('success', __('netkeep.integrations.inventory_created'));
    }

    public function syncInventory(InventorySource $source, InventorySynchronizer $sync, AuditLogger $audit): RedirectResponse
    {
        try {
            $result = $sync->sync($source);
            $audit->record('integration.inventory_synced', $source, $result);

            return back()->with('success', __('netkeep.integrations.sync_completed', $result));
        } catch (InventorySyncBusy $busy) {
            $audit->record('integration.inventory_deferred', $source, ['reason' => $busy->getMessage()]);

            return back()->with('warning', __($busy->restoring ? 'netkeep.integrations.sync_restoring' : 'netkeep.integrations.sync_deferred'));
        } catch (\Throwable) {
            $source->update(['last_error' => 'inventory_sync_failed']);
            $audit->record('integration.inventory_failed', $source, ['error_code' => 'inventory_sync_failed']);

            return back()->with('error', __('netkeep.integrations.sync_failed'));
        }
    }

    public function updateInventory(Request $request, InventorySource $source, AuditLogger $audit, OutboundUrlGuard $urls): RedirectResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'base_url' => ['required', 'url:http,https', 'max:1000', function (string $attribute, mixed $value, \Closure $fail): void {
                if (parse_url((string) $value, PHP_URL_USER) || parse_url((string) $value, PHP_URL_PASS)) {
                    $fail(__('netkeep.integrations.url_credentials'));
                }
            }],
            'token' => ['nullable', 'string', 'max:10000'],
            'sync_interval' => ['required', 'integer', 'between:300,86400'],
            'enabled' => ['required', 'boolean'],
            'filter_site' => ['nullable', 'string', 'max:255'],
            'filter_tag' => ['nullable', 'string', 'max:255'],
            'link_duplicates' => ['nullable', 'boolean'],
        ]);
        $urls->assertAllowed($data['base_url']);
        if (blank($data['token'] ?? null)) {
            unset($data['token']);
        }
        $settings = $source->settings ?? [];
        foreach (['filter_site', 'filter_tag'] as $key) {
            if (array_key_exists($key, $data)) {
                $settings[$key] = trim($data[$key] ?? '');
            }
            unset($data[$key]);
        }
        if (array_key_exists('link_duplicates', $data)) {
            $settings['link_duplicates'] = (bool) $data['link_duplicates'];
        }
        unset($data['link_duplicates']);
        $data['settings'] = $settings;
        $source->update($data);
        $audit->record('integration.inventory_updated', $source, ['type' => $source->type, 'base_url' => $source->base_url]);

        return back()->with('success', __('netkeep.integrations.inventory_updated'));
    }
}
