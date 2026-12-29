<?php

namespace App\Support\OAuth;

use App\Services\CanonicalUrlService;

final class OAuthRegistration
{
    public const SETTING = 'oauth.dynamic_registration';

    public const MAX_PENDING = 20;

    public static function enabled(): bool
    {
        return (bool) data_get(app(CanonicalUrlService::class)->organization()?->settings, self::SETTING, false);
    }

    /**
     * Redirect URIs must use HTTPS, or plain HTTP only on the loopback interface (RFC 8252).
     */
    public static function allowedRedirect(string $uri): bool
    {
        $parts = parse_url($uri);
        if ($parts === false || ! isset($parts['scheme'], $parts['host']) || isset($parts['fragment']) || isset($parts['user'])) {
            return false;
        }
        $scheme = strtolower($parts['scheme']);
        $host = strtolower(trim($parts['host'], '[]'));

        return $scheme === 'https' || ($scheme === 'http' && in_array($host, ['127.0.0.1', '::1', 'localhost'], true));
    }
}
