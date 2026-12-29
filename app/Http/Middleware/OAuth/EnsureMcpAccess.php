<?php

namespace App\Http\Middleware\OAuth;

use App\Models\User;
use App\Support\Api\Problem;
use App\Support\OAuth\OAuthScopes;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Lets an OAuth token reach the MCP server only when the person is still active and granted the MCP scope.
 * Personal API tokens are already checked when Sanctum authenticates them.
 */
class EnsureMcpAccess
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user instanceof User || ! $user->is_active) {
            return Problem::response(401, 'unauthenticated', __('netkeep.api.unauthenticated'));
        }
        if ($request->attributes->has('netkeep.oauth_client_id') && ! $user->tokenCan(OAuthScopes::MCP)) {
            return Problem::response(403, 'insufficient_scope', __('netkeep.api.insufficient_scope', ['scope' => OAuthScopes::MCP]), [
                'required_scope' => OAuthScopes::MCP,
            ]);
        }

        return $next($request);
    }
}
