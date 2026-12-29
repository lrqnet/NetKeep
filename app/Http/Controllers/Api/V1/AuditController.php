<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class AuditController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $filters = $request->validate(['action' => ['nullable', 'string', 'max:255'], 'origin' => ['nullable', 'in:web,api,mcp'], 'api_token_id' => ['nullable', 'integer', 'min:1']]);
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\AuditEventResource::collection(Models\AuditEvent::query()
            ->when($filters['action'] ?? null, fn ($query, $value) => $query
                ->where('action', 'like', $value.'%'))
            ->when($filters['origin'] ?? null, fn ($query, $value) => $query
                ->where('origin', $value))
            ->when($filters['api_token_id'] ?? null, fn ($query, $value) => $query
                ->where('api_token_id', $value))
            ->latest()
            ->orderByDesc('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }
}
