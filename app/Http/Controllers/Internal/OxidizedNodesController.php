<?php

namespace App\Http\Controllers\Internal;

use App\Enums\DeviceApprovalStatus;
use App\Http\Controllers\Controller;
use App\Models\Device;
use App\Services\DeviceApprovalService;
use App\Services\DeviceSafetyPolicy;
use App\Services\OxidizedNodePresenter;
use Illuminate\Http\JsonResponse;

class OxidizedNodesController extends Controller
{
    public function __invoke(
        OxidizedNodePresenter $presenter,
        DeviceApprovalService $approval,
        DeviceSafetyPolicy $safety,
    ): JsonResponse {
        $devices = Device::query()
            ->where('enabled', true)
            ->where('approval_status', DeviceApprovalStatus::Approved)
            ->with(['credentials', 'group', 'customModel'])
            ->lazyById(500, 'uuid');

        // Buffer only the encoded catalog so a later failure cannot send a partial credential list.
        $json = '[';
        foreach ($devices as $device) {
            if (! $approval->isCurrent($device) || ! $safety->allows($device)) {
                continue;
            }
            if ($json !== '[') {
                $json .= ',';
            }
            $json .= json_encode($presenter->present($device), JSON_THROW_ON_ERROR);
        }

        if ($json === '[') {
            $json .= json_encode([
                'name' => '__netkeep_bootstrap__',
                'ip' => '192.0.2.1',
                'model' => 'ios',
                'group' => '__netkeep_internal__',
                'username' => 'disabled',
                'password' => 'disabled',
                'input' => 'ssh',
                'ssh_port' => 22,
                'timeout' => 1,
                'remove_secret' => 'true',
            ], JSON_THROW_ON_ERROR);
        }
        $json .= ']';

        return JsonResponse::fromJsonString($json)
            ->header('Cache-Control', 'no-store, private')
            ->header('X-Content-Type-Options', 'nosniff');
    }
}
