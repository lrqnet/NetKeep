<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Devices\DeviceRules;
use App\Actions\Devices\SaveDevice;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1\DeviceResource;
use App\Models\Device;
use App\Models\User;
use App\Services\CollectionCoverage;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Validation\Rule;

class DeviceController extends Controller
{
    private const RELATIONS = ['site:id,name', 'group:id,name', 'tags:id,name'];

    public function index(Request $request, CollectionCoverage $coverage): AnonymousResourceCollection
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:255'],
            'coverage' => ['nullable', Rule::in(CollectionCoverage::FILTERS)],
            'site_id' => ['nullable', 'integer', 'min:1'],
            'status' => ['nullable', 'string', 'max:32'],
            'approval_status' => ['nullable', 'string', 'max:32'],
            'limit' => ['nullable', 'integer', 'between:1,100'],
        ]);
        /** @var User $user */
        $user = $request->user();
        $canManage = $user->role->canManageInventory();
        $search = trim($filters['search'] ?? '');

        $query = Device::query()->with(self::RELATIONS);
        if (($filters['coverage'] ?? '') !== '') {
            $coverage->filter($query, $filters['coverage']);
        }
        $devices = $query
            ->when($filters['site_id'] ?? null, fn ($query, $site) => $query->where('site_id', $site))
            ->when($filters['status'] ?? null, fn ($query, $status) => $query->where('status', $status))
            ->when($filters['approval_status'] ?? null, fn ($query, $status) => $query->where('approval_status', $status))
            ->when($search !== '', fn ($query) => $query->where(function ($query) use ($search, $canManage): void {
                $query->whereLike('name', "%{$search}%");
                if ($canManage) {
                    $query->orWhereLike('ip_address', "%{$search}%")->orWhereLike('hostname', "%{$search}%");
                }
            }))
            ->orderBy('id')
            ->cursorPaginate((int) ($filters['limit'] ?? 25))
            ->withQueryString();

        return DeviceResource::collection($devices);
    }

    public function show(Device $device): JsonResponse
    {
        $device->load(self::RELATIONS);

        return (new DeviceResource($device))->response()->header('ETag', ETag::for($device));
    }

    public function store(Request $request, SaveDevice $devices): JsonResponse
    {
        $device = $devices->create(DeviceRules::normalize($request->validate(DeviceRules::rules())));
        $device->load(self::RELATIONS);

        return (new DeviceResource($device))
            ->response()
            ->setStatusCode(201)
            ->header('Location', route('api.devices.show', $device))
            ->header('ETag', ETag::for($device));
    }

    public function update(Request $request, Device $device, SaveDevice $devices): JsonResponse
    {
        ETag::assertCurrent($request, $device);
        $current = [
            ...$device->only([
                'name', 'hostname', 'ip_address', 'port', 'transport', 'manufacturer', 'hardware_model',
                'oxidized_model', 'site_id', 'device_group_id', 'credential_profile_id', 'username_override',
                'backup_interval', 'timeout', 'remove_secrets',
            ]),
            'tags' => $device->tags()->pluck('name')->all(),
        ];
        $input = $request->except(['enabled']);
        $data = validator([...$current, ...$input], DeviceRules::rules($device))->validate();
        $updated = $devices->update($device, DeviceRules::normalize($data), array_keys($input));
        $updated->load(self::RELATIONS);

        return (new DeviceResource($updated))->response()->header('ETag', ETag::for($updated));
    }

    public function destroy(Request $request, Device $device, SaveDevice $devices): Response
    {
        ETag::assertCurrent($request, $device);
        $devices->delete($device);

        return response()->noContent();
    }
}
