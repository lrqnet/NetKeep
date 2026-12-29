<?php

namespace App\Support\OAuth;

use App\Services\CanonicalUrlService;
use Illuminate\Http\Request;

final class OAuthEndpoints
{
    /**
     * The authorization server always lives on the canonical address, where people sign in.
     */
    public static function issuer(): string
    {
        return rtrim(app(CanonicalUrlService::class)->url() ?? url('/'), '/');
    }

    public static function resource(Request $request): string
    {
        return rtrim($request->getSchemeAndHttpHost(), '/').'/mcp';
    }

    /**
     * Resources a token may be issued for: the MCP endpoint on the canonical address and on every API IP address.
     *
     * @return list<string>
     */
    public static function resources(): array
    {
        $urls = app(CanonicalUrlService::class);
        $resources = [self::issuer().'/mcp'];
        foreach ($urls->organization()->api_addresses ?? [] as $address) {
            $host = str_contains($address, ':') ? '['.$address.']' : $address;
            $resources[] = 'https://'.$host.'/mcp';
        }

        return array_values(array_unique($resources));
    }
}
