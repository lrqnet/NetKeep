<?php

namespace App\Http\Controllers;

use App\Actions\Admin\UpdateSystem;
use App\Enums\DangerousFeature;
use App\Models\Organization;
use App\Services\CollectionCoverage;
use DateTimeZone;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class SystemSettingsController extends Controller
{
    public function index(CollectionCoverage $coverage): Response
    {
        $organization = Organization::query()->firstOrFail();
        $settings = $organization->settings ?? [];

        return Inertia::render('system/index', [
            'organization' => $organization,
            'timezones' => DateTimeZone::listIdentifiers(),
            'collectionCapacity' => $coverage->report()['capacity'],
            'dangerousFeatures' => collect(DangerousFeature::cases())->mapWithKeys(
                fn (DangerousFeature $feature): array => [
                    $feature->value => (bool) data_get($settings, "dangerous_features.{$feature->value}.enabled", false),
                ],
            ),
        ]);
    }

    public function rootCa(): \Symfony\Component\HttpFoundation\Response
    {
        $path = rtrim((string) config('netkeep.caddy_data_path', '/data/caddy'), '/').'/pki/authorities/local/root.crt';
        if (! is_file($path) || ! is_readable($path) || ! filesize($path)) {
            return response(__('netkeep.system.ca_missing'), 404, ['Content-Type' => 'text/plain; charset=UTF-8']);
        }

        return response()->download($path, 'netkeep-root-ca.crt', ['Content-Type' => 'application/x-x509-ca-cert']);
    }

    public function update(Request $request, UpdateSystem $action): RedirectResponse
    {
        $redirect = $action->handle($request);
        if ($redirect !== null) {
            return redirect()->away($redirect);
        }

        return back()->with('success', __('netkeep.system.updated'));
    }
}
