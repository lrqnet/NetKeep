<?php

namespace App\Support\OAuth;

use App\Enums\ApiScope;
use App\Enums\UserRole;
use Laravel\Mcp\Server\Registrar;

final class OAuthScopes
{
    public const MCP = Registrar::OAUTH_SCOPE;

    /** @return array<string, string> */
    public static function definitions(): array
    {
        $scopes = [self::MCP => 'Use the NetKeep MCP server'];
        foreach (ApiScope::cases() as $scope) {
            $scopes[$scope->value] = $scope->value;
        }

        return $scopes;
    }

    /**
     * Scopes in a request that the user's role does not allow.
     *
     * @param  list<string>  $requested
     * @return list<string>
     */
    public static function beyondRole(array $requested, UserRole $role): array
    {
        $grantable = array_map(fn (ApiScope $scope): string => $scope->value, ApiScope::grantableTo($role));

        return array_values(array_filter(
            $requested,
            fn (string $scope): bool => $scope !== self::MCP && ! in_array($scope, $grantable, true),
        ));
    }

    /** @return list<string> */
    public static function parse(?string $scope): array
    {
        return array_values(array_unique(array_filter(explode(' ', trim((string) $scope)))));
    }
}
