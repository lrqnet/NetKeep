<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Devices\DeviceApprovalSnapshot;
use App\Enums\ApprovalAction;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Models\Device;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class DeviceApprovalController extends Controller
{
    use RequestsApproval;

    public function store(Request $request, Device $device): JsonResponse
    {
        return $this->requestApproval($request, ApprovalAction::DeviceApprove, $device, DeviceApprovalSnapshot::capture($device));
    }

    public function destroy(Request $request, Device $device): JsonResponse
    {
        return $this->requestApproval($request, ApprovalAction::DeviceRevokeApproval, $device, DeviceApprovalSnapshot::capture($device));
    }
}
