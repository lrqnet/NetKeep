<?php

namespace App\Http\Middleware\Api;

use App\Models\Organization;
use App\Support\Api\Problem;
use Closure;
use Illuminate\Http\Request;
use Laravel\Passport\Passport;
use Symfony\Component\HttpFoundation\Response;

class PrepareApiRequest
{
    public function handle(Request $request, Closure $next, string $origin = 'api'): Response
    {
        if ($origin === 'mcp') {
            $request->cookies->remove(Passport::cookie());
        }
        $request->attributes->set('netkeep.origin', $request->attributes->get('netkeep.origin', $origin));
        $request->headers->set('Accept', 'application/json');

        if (! Organization::query()->whereNotNull('setup_completed_at')->exists()) {
            return $this->secure(Problem::response(409, 'setup_incomplete', __('netkeep.api.setup_incomplete')));
        }

        return $this->secure($next($request));
    }

    private function secure(Response $response): Response
    {
        $response->headers->set('Cache-Control', 'no-store');
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('Referrer-Policy', 'no-referrer');
        $response->headers->remove('Set-Cookie');

        return $response;
    }
}
