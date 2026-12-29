<?php

namespace App\Http\Controllers\Internal;

use App\Http\Controllers\Controller;
use App\Models\Organization;
use App\Services\CanonicalUrlService;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class CaddyDomainController extends Controller
{
    public function __invoke(Request $request): Response
    {
        $domain = strtolower((string) $request->query('domain'));
        $allowed = Organization::query()
            ->get()
            ->contains(function (Organization $organization) use ($domain): bool {
                $canonicalHost = strtolower((string) parse_url(
                    (string) $organization->canonical_url,
                    PHP_URL_HOST,
                ));

                return $domain !== '' && (strtolower((string) $organization->domain) === $domain
                    || trim($canonicalHost, '[]') === $domain
                    || in_array(CanonicalUrlService::ipLiteral($domain), $organization->api_addresses ?? [], true));
            });

        return response('', $allowed ? 200 : 403);
    }
}
