<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Inventory\CreateCatalogItem;
use App\Actions\Inventory\DeleteCatalogItem;
use App\Actions\Inventory\RenameCatalogItem;
use App\Http\Controllers\Controller;
use App\Models\DeviceGroup;
use App\Models\Site;
use App\Models\Tag;
use App\Services\AuditLogger;
use App\Support\Api\ETag;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class CatalogController extends Controller
{
    private const TYPES = ['site' => Site::class, 'group' => DeviceGroup::class, 'tag' => Tag::class];

    public function index(Request $request, string $kind): JsonResponse
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;
        $page = self::TYPES[$kind]::query()->orderBy('id')->cursorPaginate((int) $limit)->withQueryString();

        return response()->json(['data' => $page->items(), 'meta' => ['per_page' => $page->perPage(), 'next_cursor' => $page->nextCursor()?->encode(), 'prev_cursor' => $page->previousCursor()?->encode()]]);
    }

    private function item(Model $item): JsonResponse
    {
        return response()->json(['data' => $item])->header('ETag', ETag::for($item));
    }

    public function show(int $id, string $kind): JsonResponse
    {
        return $this->item(self::TYPES[$kind]::query()->findOrFail($id));
    }

    public function store(Request $request, CreateCatalogItem $action, AuditLogger $audit, string $kind): JsonResponse
    {
        $item = $action->handle($request, $kind, $audit)->refresh();

        return $this->item($item)->setStatusCode(201)->header('Location', $request->url().'/'.$item->getKey());
    }

    public function update(Request $request, RenameCatalogItem $action, AuditLogger $audit, int $id, string $kind): JsonResponse
    {
        $item = self::TYPES[$kind]::query()->findOrFail($id);
        ETag::assertCurrent($request, $item);

        return $this->item($action->handle($request, $item, $kind, $audit));
    }

    public function destroy(Request $request, DeleteCatalogItem $action, AuditLogger $audit, int $id, string $kind): Response
    {
        $item = self::TYPES[$kind]::query()->findOrFail($id);
        ETag::assertCurrent($request, $item);
        $action->handle($item, $kind, $audit);

        return response()->noContent();
    }
}
