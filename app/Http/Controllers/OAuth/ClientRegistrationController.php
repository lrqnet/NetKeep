<?php

namespace App\Http\Controllers\OAuth;

use App\Http\Controllers\Controller;
use App\Models\OAuthClient;
use App\Services\AuditLogger;
use App\Support\OAuth\OAuthRegistration;
use App\Support\OAuth\OAuthScopes;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Laravel\Passport\ClientRepository;

/**
 * Dynamic client registration (RFC 7591). Registered clients stay blocked until a person approves them in the panel.
 */
class ClientRegistrationController extends Controller
{
    public function __invoke(Request $request, ClientRepository $clients, AuditLogger $audit): JsonResponse
    {
        if (! OAuthRegistration::enabled()) {
            return $this->error('access_denied', __('netkeep.oauth.registration_disabled'), 403);
        }
        $validator = Validator::make($request->all(), [
            'client_name' => ['required', 'string', 'min:1', 'max:100'],
            'redirect_uris' => ['required', 'array', 'min:1', 'max:5'],
            'redirect_uris.*' => ['required', 'string', 'max:1024', function (string $attribute, mixed $value, \Closure $fail): void {
                if (! is_string($value) || ! OAuthRegistration::allowedRedirect($value)) {
                    $fail(__('netkeep.oauth.invalid_redirect'));
                }
            }],
            'token_endpoint_auth_method' => ['nullable', 'in:none'],
            'grant_types' => ['nullable', 'array'],
            'grant_types.*' => ['in:authorization_code,refresh_token'],
            'response_types' => ['nullable', 'array'],
            'response_types.*' => ['in:code'],
        ]);
        if ($validator->fails()) {
            $redirectError = $validator->errors()->first('redirect_uris*');

            return $this->error(
                $redirectError !== '' ? 'invalid_redirect_uri' : 'invalid_client_metadata',
                $redirectError !== '' ? $redirectError : $validator->errors()->first(),
                400,
            );
        }
        if (OAuthClient::query()->where('registration', OAuthClient::REGISTRATION_DYNAMIC)->whereNull('approved_at')->count() >= OAuthRegistration::MAX_PENDING) {
            return $this->error('temporarily_unavailable', __('netkeep.oauth.too_many_pending'), 429);
        }

        /** @var array{client_name: string, redirect_uris: list<string>} $data */
        $data = $validator->validated();
        $client = $clients->createAuthorizationCodeGrantClient($data['client_name'], $data['redirect_uris'], confidential: false);
        $client->forceFill(['revoked' => true, 'registration' => OAuthClient::REGISTRATION_DYNAMIC])->save();
        $audit->record('oauth.client_registered', $client, ['name' => $client->name, 'redirect_uris' => $data['redirect_uris']]);

        return response()->json([
            'client_id' => (string) $client->getKey(),
            'client_name' => $client->name,
            'redirect_uris' => $data['redirect_uris'],
            'grant_types' => ['authorization_code', 'refresh_token'],
            'response_types' => ['code'],
            'token_endpoint_auth_method' => 'none',
            'scope' => implode(' ', array_keys(OAuthScopes::definitions())),
        ], 201, ['Cache-Control' => 'no-store']);
    }

    private function error(string $error, string $description, int $status): JsonResponse
    {
        return response()->json(['error' => $error, 'error_description' => $description], $status, ['Cache-Control' => 'no-store']);
    }
}
