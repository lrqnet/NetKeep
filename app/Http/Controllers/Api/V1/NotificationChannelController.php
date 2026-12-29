<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class NotificationChannelController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\NotificationChannelResource::collection(Models\NotificationChannel::query()
            ->orderBy('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }

    public function show(Models\NotificationChannel $channel): JsonResponse
    {
        return (new V1\NotificationChannelResource($channel))->response()->header('ETag', ETag::for($channel));
    }

    public function store(Request $request, Admin\CreateChannel $action): JsonResponse
    {
        return $this->show($action->handle($request)->refresh())->setStatusCode(201);
    }

    public function update(Request $request, Models\NotificationChannel $channel, Admin\UpdateChannel $action): JsonResponse
    {
        ETag::assertCurrent($request, $channel);
        $action->handle($request, $channel);

        return $this->show($channel);
    }

    public function test(Models\NotificationChannel $channel, Admin\TestChannel $action): JsonResponse
    {
        $action->handle($channel);

        return $this->show($channel);
    }
}
