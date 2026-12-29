<?php

namespace App\Http\Middleware\OAuth;

use App\Models\User;
use App\Support\OAuth\OAuthEndpoints;
use App\Support\OAuth\OAuthScopes;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces the OAuth 2.1 profile NetKeep accepts before Passport handles an authorization request:
 * the authorization code flow, PKCE with S256, a known resource and scopes within the person's role.
 */
class ValidateAuthorizationRequest
{
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->query('response_type') !== 'code') {
            return $this->refuse('unsupported_response_type', __('netkeep.oauth.code_flow_only'));
        }
        $challenge = $request->query('code_challenge');
        if (! is_string($challenge) || preg_match('/^[A-Za-z0-9\-._~]{43,128}$/D', $challenge) !== 1
            || $request->query('code_challenge_method') !== 'S256') {
            return $this->refuse('invalid_request', __('netkeep.oauth.pkce_required'));
        }
        $resource = $request->query('resource');
        if ($resource !== null && (! is_string($resource) || ! in_array(rtrim($resource, '/'), OAuthEndpoints::resources(), true))) {
            return $this->refuse('invalid_target', __('netkeep.oauth.unknown_resource'));
        }
        $user = $request->user();
        $scope = $request->query('scope');
        if ($user instanceof User && OAuthScopes::beyondRole(OAuthScopes::parse(is_string($scope) ? $scope : null), $user->role) !== []) {
            return $this->refuse('invalid_scope', __('netkeep.oauth.scope_beyond_role'));
        }

        return $next($request);
    }

    private function refuse(string $error, string $description): Response
    {
        return response()->json(['error' => $error, 'error_description' => $description], 400, ['Cache-Control' => 'no-store']);
    }
}
