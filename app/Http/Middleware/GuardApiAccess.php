<?php

namespace App\Http\Middleware;

use App\Models\ApiToken;
use App\Services\AuditLogger;
use App\Services\CanonicalUrlService;
use App\Support\Api\Problem;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Symfony\Component\HttpFoundation\IpUtils;
use Symfony\Component\HttpFoundation\Response;

class GuardApiAccess
{
    public static function matches(Request $request): bool
    {
        return $request->is('api/*', 'mcp', 'mcp/*', 'oauth/*', '.well-known/*');
    }

    public function handle(Request $request, Closure $next): Response
    {
        if (! self::matches($request) && ! CanonicalUrlService::isIpHost($request->getHost())) {
            return $next($request);
        }

        $urls = app(CanonicalUrlService::class);
        $host = $request->getHost();
        $ip = CanonicalUrlService::isIpHost($host) ? CanonicalUrlService::ipLiteral(trim($host, '[]')) : null;
        $canonical = strtolower((string) parse_url((string) $urls->url(), PHP_URL_HOST));
        $primary = $ip ? CanonicalUrlService::ipLiteral(trim($canonical, '[]')) === $ip : $host === $canonical;
        $organization = $urls->organization();
        $listed = $ip && in_array($ip, $organization->api_addresses ?? [], true);
        if (! self::matches($request)) {
            return $listed && ! $primary ? $this->problem(404) : $next($request);
        }

        if (! $request->is('oauth/authorize')) {
            $request->headers->set('Accept', 'application/json');
        }
        if (! $request->isSecure()) {
            $feature = data_get($organization?->settings, 'dangerous_features.http_ip_api', []);
            $client = $request->ip();
            if (! $ip || ! $request->is('api/*', 'mcp', 'mcp/*') || ! ($feature['enabled'] ?? false)
                || ! $client || ! IpUtils::checkIp($client, $feature['source_cidrs'] ?? [])) {
                return $this->problem(403);
            }
            if (! $primary && ! $listed) {
                return $this->problem(403);
            }
            $bearer = $request->bearerToken();
            if ($request->is('mcp', 'mcp/*') && $bearer !== null
                && (! preg_match('/^\d+\|nk_/', $bearer) || ! ApiToken::findToken($bearer))) {
                return $this->problem(403);
            }
            if (Cache::add('http-ip-api:'.$client, true, 3600)) {
                app(AuditLogger::class)->record('security.http_ip_api.used', $organization);
            }
        }

        if (! $primary && ! $listed) {
            return $this->problem(404);
        }

        $response = $next($request);
        if ($response->getStatusCode() === 404 && ! $response->headers->contains('Content-Type', 'application/problem+json')) {
            return $this->problem(404);
        }

        return $response;
    }

    private function problem(int $status): Response
    {
        return $status === 404
            ? Problem::response(404, 'not_found', __('netkeep.api.not_found'))
            : Problem::response($status, 'api_access_denied', __('netkeep.api.access_denied'));
    }
}
