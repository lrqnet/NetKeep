<?php

namespace App\Http\Middleware;

use App\Services\CanonicalUrlService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class SecurityHeaders
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Frame-Options', 'DENY');
        $response->headers->set('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->headers->set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        if ($this->onCanonicalDomain($request)) {
            // Only the canonical domain is pinned; subdomains may host other services.
            $response->headers->set('Strict-Transport-Security', 'max-age=15552000');
        }
        $response->headers->set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'");

        return $response;
    }

    private function onCanonicalDomain(Request $request): bool
    {
        if (! $request->isSecure()) {
            return false;
        }
        $canonical = app(CanonicalUrlService::class)->url();
        $host = $canonical ? strtolower((string) parse_url($canonical, PHP_URL_HOST)) : '';

        return $host !== ''
            && ! CanonicalUrlService::isIpHost($host)
            && strcasecmp($request->getHost(), $host) === 0;
    }
}
