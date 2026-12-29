<?php

namespace App\Http\Middleware\OAuth;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Laravel\Passport\Guards\TokenGuard;
use Symfony\Component\HttpFoundation\Response;

/**
 * Records which OAuth client made an MCP request so the audit log and approvals can show it.
 */
class IdentifyOAuthClient
{
    public function handle(Request $request, Closure $next): Response
    {
        $guard = Auth::guard('mcp');
        if ($guard instanceof TokenGuard && $guard->hasUser()) {
            $client = $guard->client();
            if ($client !== null) {
                $request->attributes->set('netkeep.oauth_client_id', (string) $client->getKey());
            }
        }

        return $next($request);
    }
}
