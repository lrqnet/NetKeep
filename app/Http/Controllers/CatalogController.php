<?php

namespace App\Http\Controllers;

use App\Actions\Inventory\CreateCatalogItem;
use App\Actions\Inventory\DeleteCatalogItem;
use App\Models\DeviceGroup;
use App\Models\HardwareModel;
use App\Models\Manufacturer;
use App\Models\Site;
use App\Models\Tag;
use App\Services\AuditLogger;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class CatalogController extends Controller
{
    public function index(Request $request): Response
    {
        $search = mb_substr(trim((string) $request->query('search', '')), 0, 120);
        $filter = fn ($query) => $query->when($search !== '', fn ($query) => $query->whereRaw('LOWER(name) LIKE ?', ['%'.mb_strtolower($search).'%']));

        return Inertia::render('catalog/index', [
            'sites' => $filter(Site::query())->orderBy('name')->paginate(25, ['*'], 'sites_page')->withQueryString(),
            'groups' => $filter(DeviceGroup::query())->orderBy('name')->paginate(25, ['*'], 'groups_page')->withQueryString(),
            'tags' => $filter(Tag::query())->orderBy('name')->paginate(25, ['*'], 'tags_page')->withQueryString(),
            'manufacturers' => $filter(Manufacturer::query())->orderBy('name')->paginate(25, ['*'], 'manufacturers_page')->withQueryString(),
            'manufacturerOptions' => Manufacturer::query()->orderBy('name')->get(['id', 'name']),
            'hardwareModels' => $filter(HardwareModel::query())
                ->with('manufacturer:id,name')
                ->orderBy('name')
                ->paginate(25, ['*'], 'models_page')->withQueryString(),
            'filters' => ['search' => $search],
        ]);
    }

    public function store(Request $request, AuditLogger $audit, CreateCatalogItem $action): RedirectResponse
    {
        $action->handle($request, (string) $request->input('kind'), $audit);

        return back()->with('success', __('netkeep.catalog.created'));
    }

    public function destroy(string $kind, int $id, AuditLogger $audit, DeleteCatalogItem $action): RedirectResponse
    {
        $action->handle($this->resolve($kind, $id), $kind, $audit);

        return back()->with('success', __('netkeep.catalog.deleted'));
    }

    private function resolve(string $kind, int $id): Model
    {
        return match ($kind) {
            'site' => Site::query()->findOrFail($id),
            'group' => DeviceGroup::query()->findOrFail($id),
            'tag' => Tag::query()->findOrFail($id),
            'manufacturer' => Manufacturer::query()->findOrFail($id),
            'hardware_model' => HardwareModel::query()->findOrFail($id),
            default => abort(404),
        };
    }
}
