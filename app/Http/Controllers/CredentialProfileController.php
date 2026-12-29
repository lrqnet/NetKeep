<?php

namespace App\Http\Controllers;

use App\Actions\Inventory\CreateCredential;
use App\Actions\Inventory\DeleteCredential;
use App\Actions\Inventory\UpdateCredential;
use App\Models\CredentialProfile;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class CredentialProfileController extends Controller
{
    public function index(): Response
    {
        return Inertia::render('credentials/index', [
            'profiles' => CredentialProfile::query()
                ->withCount('devices')
                ->orderBy('name')
                ->get()
                ->map(fn (CredentialProfile $profile): array => [
                    'id' => $profile->id,
                    'name' => $profile->name,
                    'username' => $profile->username,
                    'notes' => $profile->notes,
                    'devices_count' => $profile->devices_count,
                    'has_password' => filled($profile->password),
                    'has_enable' => filled($profile->enable_secret),
                    'has_private_key' => filled($profile->private_key),
                    'updated_at' => $profile->updated_at,
                ]),
        ]);
    }

    public function store(Request $request, CreateCredential $action): RedirectResponse
    {
        $action->handle($request);

        return back()->with('success', __('netkeep.credentials.created'));
    }

    public function update(Request $request, CredentialProfile $credential, UpdateCredential $action): RedirectResponse
    {
        $action->handle($request, $credential);

        return back()->with('success', __('netkeep.credentials.updated'));
    }

    public function destroy(CredentialProfile $credential, DeleteCredential $action): RedirectResponse
    {
        $action->handle($credential);

        return back()->with('success', __('netkeep.credentials.deleted'));
    }
}
