<?php

namespace App\Services;

use App\Models\Organization;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\URL;

class CanonicalUrlService
{
    /** @var array{url: ?string}|null */
    private ?array $resolved = null;

    private ?Organization $organization = null;

    public function organization(): ?Organization
    {
        $this->url();

        return $this->organization;
    }

    public function normalize(string $url): string
    {
        // Match the entire authority so a malformed IPv6 literal cannot be parsed as a host and port.
        if (preg_match('~\Ahttps://(\[[a-fA-F0-9:.]+\]|[\pL\pM\pN.-]+)(?::([0-9]{1,5}))?/?\z~u', $url, $parts) !== 1) {
            throw new \InvalidArgumentException('canonical_url_origin_only');
        }
        $host = strtolower($parts[1]);
        if (! self::isIpHost($host)) {
            if (str_starts_with($host, '[')) {
                throw new \InvalidArgumentException('canonical_url_origin_only');
            }
            $host = idn_to_ascii($host, IDNA_NONTRANSITIONAL_TO_ASCII | IDNA_USE_STD3_RULES);
            if ($host === false || filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME) === false
                || preg_match('/(?:\A|\.)[0-9]+\.?\z/', $host)) {
                throw new \InvalidArgumentException('canonical_url_origin_only');
            }
        }
        $port = isset($parts[2]) ? (int) $parts[2] : null;
        if ($port !== null && ($port < 1 || $port > 65535)) {
            throw new \InvalidArgumentException('canonical_url_origin_only');
        }

        return 'https://'.$host.($port !== null ? ':'.$port : '');
    }

    public static function ipLiteral(string $ip): ?string
    {
        if (! filter_var($ip, FILTER_VALIDATE_IP)) {
            return null;
        }

        return (string) inet_ntop((string) inet_pton($ip));
    }

    public static function isIpHost(string $host): bool
    {
        if (str_starts_with($host, '[') && str_ends_with($host, ']')) {
            return filter_var(substr($host, 1, -1), FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
        }

        return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false;
    }

    /**
     * Several middleware read the URL on every request, so the lookup runs once per scoped instance.
     */
    public function url(): ?string
    {
        return ($this->resolved ??= ['url' => $this->lookup()])['url'];
    }

    public function forget(): void
    {
        $this->resolved = null;
        $this->organization = null;
    }

    private function lookup(): ?string
    {
        if (! Schema::hasTable('organizations')) {
            return null;
        }

        $organization = $this->organization = Organization::query()->first();
        if (! $organization) {
            return null;
        }

        if (filled($organization->canonical_url)) {
            return rtrim((string) $organization->canonical_url, '/');
        }

        return filled($organization->domain) ? 'https://'.strtolower((string) $organization->domain) : null;
    }

    public function configure(): void
    {
        $url = $this->url();
        if (! $url) {
            return;
        }

        $host = parse_url($url, PHP_URL_HOST);
        config([
            'app.url' => $url,
            'fortify.passkeys.relying_party_id' => $host,
            'fortify.passkeys.allowed_origins' => [$url],
            'passkeys.relying_party_id' => $host,
            'passkeys.allowed_origins' => [$url],
        ]);
        URL::forceRootUrl($url);
        URL::forceScheme('https');
    }
}
