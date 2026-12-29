<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class UpdateController extends Controller
{
    public function index(): JsonResponse
    {
        $release = Models\UpdateReleaseState::query()->firstOrNew(['organization_id' => Models\Organization::query()->firstOrFail()->id]);

        return response()->json(['data' => Admin\ReleaseSummary::for($release)]);
    }

    public function operations(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\UpdateOperationResource::collection(Models\UpdateOperation::query()
            ->where('organization_id', Models\Organization::query()->firstOrFail()->id)
            ->latest('requested_at')
            ->orderByDesc('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }
}
