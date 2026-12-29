<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Devices\DeviceApprovalSnapshot;
use App\Actions\Devices\RequestCollection;
use App\Enums\ApprovalAction;
use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\User;
use App\Services\CollectionRunSerializer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DeviceCollectionController extends Controller
{
    use RequestsApproval;

    public function index(Request $request, Device $device, CollectionRunSerializer $serializer): JsonResponse
    {
        $filters = $request->validate([
            'status' => ['nullable', Rule::enum(CollectionRunStatus::class)],
            'trigger' => ['nullable', Rule::enum(CollectionTrigger::class)],
            'limit' => ['nullable', 'integer', 'between:1,100'],
        ]);
        /** @var User $user */
        $user = $request->user();
        $runs = CollectionRun::query()
            ->where('device_id', $device->id)
            ->with(['requester:id,name', 'parent:id,uuid', 'artifacts'])
            ->when($filters['status'] ?? null, fn ($query, $status) => $query->where('status', $status))
            ->when($filters['trigger'] ?? null, fn ($query, $trigger) => $query->where('trigger', $trigger))
            ->orderByDesc('id')
            ->cursorPaginate((int) ($filters['limit'] ?? 25))
            ->withQueryString();

        return response()->json([
            'data' => collect($runs->items())->map(fn (CollectionRun $run): array => $serializer->run($run, $user))->values(),
            'meta' => [
                'per_page' => $runs->perPage(),
                'next_cursor' => $runs->nextCursor()?->encode(),
                'prev_cursor' => $runs->previousCursor()?->encode(),
            ],
        ]);
    }

    public function store(Request $request, Device $device, RequestCollection $collection, CollectionRunSerializer $serializer): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $run = $collection->handle($device, $user);

        return response()->json(['data' => $serializer->run($run->refresh(), $user)], 202);
    }

    public function force(Request $request, Device $device): JsonResponse
    {
        $request->validate(['risk_confirmation' => ['required', Rule::in(['FORCE'])]]);

        return $this->requestApproval($request, ApprovalAction::DeviceForceCollect, $device, DeviceApprovalSnapshot::capture($device));
    }
}
