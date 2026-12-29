<?php

namespace App\Http\Controllers;

use App\Actions\OAuth\RevokeOAuthAccess;
use App\Models\OAuthClient;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CanonicalUrlService;
use App\Support\OAuth\OAuthEndpoints;
use App\Support\OAuth\OAuthRegistration;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Inertia\Response;
use Laravel\Passport\ClientRepository;

class OAuthClientController extends Controller
{
    public function index(): Response
    {
        $active = DB::table('oauth_access_tokens')
            ->where('revoked', false)
            ->where('expires_at', '>', now())
            ->selectRaw('client_id, count(*) as total, max(created_at) as last_issued_at')
            ->groupBy('client_id')
            ->get()
            ->keyBy('client_id');

        return Inertia::render('oauth/clients', [
            'clients' => OAuthClient::query()->latest('created_at')->get()->map(fn (OAuthClient $client): array => [
                'id' => $client->id,
                'name' => $client->name,
                'redirectUris' => $client->redirect_uris,
                'registration' => $client->registration,
                'status' => $client->revoked ? ($client->approved_at === null ? 'pending' : 'revoked') : 'approved',
                'approvedAt' => $client->approved_at?->toIso8601String(),
                'createdAt' => $client->created_at?->toIso8601String(),
                'activeTokens' => (int) ($active[$client->id]->total ?? 0),
                'lastIssuedAt' => $active[$client->id]->last_issued_at ?? null,
            ])->values(),
            'dynamicRegistration' => OAuthRegistration::enabled(),
            'endpoints' => [
                'mcp' => OAuthEndpoints::issuer().'/mcp',
                'metadata' => OAuthEndpoints::issuer().'/.well-known/oauth-authorization-server',
            ],
        ]);
    }

    public function store(Request $request, ClientRepository $clients, AuditLogger $audit): RedirectResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'redirect_uris' => ['required', 'array', 'min:1', 'max:5'],
            'redirect_uris.*' => ['required', 'string', 'max:1024', function (string $attribute, mixed $value, \Closure $fail): void {
                if (! is_string($value) || ! OAuthRegistration::allowedRedirect($value)) {
                    $fail(__('netkeep.oauth.invalid_redirect'));
                }
            }],
        ]);
        $client = $clients->createAuthorizationCodeGrantClient($data['name'], array_values($data['redirect_uris']), confidential: false);
        $client->forceFill([
            'registration' => OAuthClient::REGISTRATION_PANEL,
            'approved_by_id' => $this->actor($request)->id,
            'approved_at' => now(),
        ])->save();
        $audit->record('oauth.client_created', $client, ['name' => $client->name, 'redirect_uris' => $data['redirect_uris']]);

        return back()->with('success', __('netkeep.oauth.client_created'));
    }

    public function approve(Request $request, OAuthClient $client, AuditLogger $audit): RedirectResponse
    {
        $client->forceFill(['revoked' => false, 'approved_by_id' => $this->actor($request)->id, 'approved_at' => now()])->save();
        $audit->record('oauth.client_approved', $client, ['name' => $client->name]);

        return back()->with('success', __('netkeep.oauth.client_approved'));
    }

    public function revoke(OAuthClient $client, RevokeOAuthAccess $access, AuditLogger $audit): RedirectResponse
    {
        DB::transaction(function () use ($client, $access): void {
            $client->forceFill(['revoked' => true])->save();
            $access->forClient($client->id);
        });
        $audit->record('oauth.client_revoked', $client, ['name' => $client->name]);

        return back()->with('success', __('netkeep.oauth.client_revoked'));
    }

    public function registration(Request $request, CanonicalUrlService $urls, AuditLogger $audit): RedirectResponse
    {
        $enabled = $request->validate(['enabled' => ['required', 'boolean']])['enabled'];
        $organization = $urls->organization();
        abort_unless($organization !== null, 404);
        $settings = $organization->settings ?? [];
        data_set($settings, OAuthRegistration::SETTING, (bool) $enabled);
        $organization->forceFill(['settings' => $settings])->save();
        $audit->record('oauth.dynamic_registration_changed', $organization, ['enabled' => (bool) $enabled]);

        return back()->with('success', __('netkeep.oauth.registration_saved'));
    }

    private function actor(Request $request): User
    {
        $user = $request->user();
        abort_unless($user instanceof User, 403);

        return $user;
    }
}
