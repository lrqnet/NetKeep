<?php

namespace App\Services;

use Illuminate\Http\Client\Response;

final class OxidizedApiResponse
{
    /** @return list<array<string, mixed>>|null */
    public static function nodes(Response $response): ?array
    {
        if (! $response->ok() || ! str_starts_with(ltrim($response->body()), '[')) {
            return null;
        }

        $nodes = $response->json();
        if (! is_array($nodes) || ! array_is_list($nodes)) {
            return null;
        }

        $seen = [];
        foreach ($nodes as $node) {
            if (! is_array($node) || ! is_string($node['name'] ?? null) || trim($node['name']) === '') {
                return null;
            }
            if (isset($seen[$node['name']])) {
                return null;
            }
            $seen[$node['name']] = true;
        }

        return $nodes;
    }

    public static function reloaded(Response $response): bool
    {
        return $response->ok() && trim($response->body()) === 'reloaded list of nodes';
    }

    public static function accepted(Response $response): bool
    {
        return $response->ok() && str_starts_with(ltrim($response->body()), '[') && $response->json() === ['ok'];
    }
}
