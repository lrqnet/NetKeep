<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Enums\DeviceStatus;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class IntegrationController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\InventorySourceResource::collection(Models\InventorySource::query()
            ->orderBy('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }

    public function show(Models\InventorySource $source): JsonResponse
    {
        return (new V1\InventorySourceResource($source))->response()->header('ETag', ETag::for($source));
    }

    public function store(Request $request, Admin\CreateSource $action): JsonResponse
    {
        return $this->show($action->handle($request)->refresh())->setStatusCode(201);
    }

    public function update(Request $request, Models\InventorySource $source, Admin\UpdateSource $action): JsonResponse
    {
        ETag::assertCurrent($request, $source);
        $request->mergeIfMissing($source->only(['name', 'base_url', 'sync_interval', 'enabled']));
        $action->handle($request, $source);

        return $this->show($source);
    }

    public function conflicts(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\DeviceConflictResource::collection(Models\Device::query()
            ->where('status', DeviceStatus::Conflict)
            ->whereNotNull('inventory_source_id')
            ->orderBy('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }

    public function resolve(Request $request, Models\Device $device, Admin\ResolveConflict $action): JsonResponse
    {
        $action->handle($request, $device);

        return response()->json(['data' => ['resolved' => true]]);
    }

    public function sync(Models\InventorySource $source, Admin\SyncSource $action): JsonResponse
    {
        return response()->json(['data' => $action->handle($source)]);
    }
}
