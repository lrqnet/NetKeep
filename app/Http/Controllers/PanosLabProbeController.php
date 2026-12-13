<?php

namespace App\Http\Controllers;

use App\Models\Device;
use App\Services\AuditLogger;
use App\Services\PanosLabProbe;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

class PanosLabProbeController extends Controller
{
    public function confirm(Request $request, Device $device, PanosLabProbe $probe): RedirectResponse
    {
        abort_unless($probe->available($request, $device), 404);

        return redirect()->route('devices.edit', $device);
    }

    public function __invoke(Request $request, Device $device, PanosLabProbe $probe, AuditLogger $audit): JsonResponse
    {
        abort_unless($request->expectsJson() && $request->isJson() && $probe->available($request, $device), 404);
        $key = $request->json('password');
        $request->json()->remove('password');
        if (! is_string($key) || ! preg_match('/\A[\x21-\x7e]{16,4096}\z/D', $key)
            || $request->json('confirm_address') !== $device->ip_address
            || $request->json('dedicated_read_only_key') !== true) {
            return response()->json(['ok' => false], 422)->header('Cache-Control', 'no-store');
        }

        try {
            $result = $probe->run($request, $device, $key);
        } catch (\Throwable) {
            $audit->record('device.panos_probe_failed', $device);

            return response()->json(['ok' => false], 502)->header('Cache-Control', 'no-store');
        }
        $audit->record('device.panos_probe_verified', $device, ['bytes' => $result['bytes']]);

        return response()->json(['ok' => true, ...$result])->header('Cache-Control', 'no-store');
    }
}
