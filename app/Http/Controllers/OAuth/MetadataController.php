<?php

namespace App\Http\Controllers\OAuth;

use App\Http\Controllers\Controller;
use App\Support\OAuth\OAuthEndpoints;
use App\Support\OAuth\OAuthRegistration;
use App\Support\OAuth\OAuthScopes;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MetadataController extends Controller
{
    public function authorizationServer(): JsonResponse
    {
        $issuer = OAuthEndpoints::issuer();

        return $this->json(array_filter([
            'issuer' => $issuer,
            'authorization_endpoint' => $issuer.'/oauth/authorize',
            'token_endpoint' => $issuer.'/oauth/token',
            'registration_endpoint' => OAuthRegistration::enabled() ? $issuer.'/oauth/register' : null,
            'response_types_supported' => ['code'],
            'grant_types_supported' => ['authorization_code', 'refresh_token'],
            'code_challenge_methods_supported' => ['S256'],
            'token_endpoint_auth_methods_supported' => ['none', 'client_secret_basic', 'client_secret_post'],
            'scopes_supported' => array_keys(OAuthScopes::definitions()),
            'service_documentation' => 'https://netkeep.dev/docs/mcp/',
        ], fn (mixed $value): bool => $value !== null));
    }

    public function protectedResource(Request $request): JsonResponse
    {
        return $this->json([
            'resource' => OAuthEndpoints::resource($request),
            'authorization_servers' => [OAuthEndpoints::issuer()],
            'scopes_supported' => array_keys(OAuthScopes::definitions()),
            'bearer_methods_supported' => ['header'],
            'resource_documentation' => 'https://netkeep.dev/docs/mcp/',
        ]);
    }

    /** @param  array<string, mixed>  $data */
    private function json(array $data): JsonResponse
    {
        return response()->json($data, 200, ['Cache-Control' => 'public, max-age=300']);
    }
}
