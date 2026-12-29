<?php

namespace App\Http\Controllers;

use App\Actions\Inventory\RequestDiagnostic;
use App\Models\Device;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DeviceDiagnosticController extends Controller
{
    public function __invoke(
        Device $device,
        Request $request,
        RequestDiagnostic $action,
    ): RedirectResponse {
        $request->validate([
            'risk_confirmation' => ['required', Rule::in(['DIAGNOSTIC'])],
        ]);
        $action->handle($device, $request->user());

        return back()->with('warning', __('netkeep.devices.diagnostic_queued'));
    }
}
