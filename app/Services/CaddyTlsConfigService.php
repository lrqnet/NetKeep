<?php

namespace App\Services;

use App\Support\AtomicFile;
use Illuminate\Support\Facades\File;
use Symfony\Component\Process\Process;

class CaddyTlsConfigService
{
    /** @param list<string>|null $addresses */
    public function configure(?string $canonicalUrl, bool $reload = true, ?array $addresses = null): bool
    {
        $target = (string) config('netkeep.caddy_dynamic_path', '/config/netkeep-canonical.caddy');
        $globalTarget = (string) config('netkeep.caddy_global_path', '/config/netkeep-global.caddy');
        if (app()->environment('testing') && str_starts_with($target, '/config/')) {
            return false;
        }

        $addresses ??= app(CanonicalUrlService::class)->organization()->api_addresses ?? [];
        $host = $this->host($canonicalUrl);
        $addresses = array_values(array_filter($addresses, fn (string $ip): bool => filter_var($ip, FILTER_VALIDATE_IP)
            && CanonicalUrlService::ipLiteral($ip) !== CanonicalUrlService::ipLiteral($host)));
        $content = $this->siteContent($canonicalUrl);
        // Route static files through the same API host guard as application requests.
        foreach ($addresses as $ip) {
            $authority = str_contains($ip, ':') ? "[{$ip}]" : $ip;
            $content .= "https://{$authority}:8443 {\n\ttls internal\n\trewrite * /index.php\n\timport netkeep_app\n}\n";
            $content .= "http://{$authority}:8080 {\n\trewrite * /index.php\n\timport netkeep_app\n}\n";
        }
        $globalContent = $this->globalContent($canonicalUrl);
        if ($addresses && ! filter_var($host, FILTER_VALIDATE_IP)) {
            $globalContent .= "default_sni {$addresses[0]}\n";
        }
        if (in_array('127.0.0.1', $addresses, true)) {
            $globalContent = str_replace('http://127.0.0.1:8080/', 'http://localhost:8080/', $globalContent);
        }
        $previous = is_file($target) ? File::get($target) : '';
        $previousGlobal = is_file($globalTarget) ? File::get($globalTarget) : '';
        $changed = $content !== $previous || $globalContent !== $previousGlobal;
        if (! $changed) {
            return false;
        }

        File::ensureDirectoryExists(dirname($target), 0700, true);

        try {
            AtomicFile::write($target, $content, 'caddy_dynamic_config_write_failed');
            AtomicFile::write($globalTarget, $globalContent, 'caddy_dynamic_config_write_failed');
            $this->caddy('validate');
        } catch (\Throwable $exception) {
            AtomicFile::write($target, $previous, 'caddy_dynamic_config_write_failed');
            AtomicFile::write($globalTarget, $previousGlobal, 'caddy_dynamic_config_write_failed');
            throw $exception;
        }

        if ($reload) {
            $this->scheduleReload($canonicalUrl);
        }

        return $reload;
    }

    public function isReady(?string $canonicalUrl): bool
    {
        $host = $this->host($canonicalUrl);
        if (filter_var($host, FILTER_VALIDATE_IP) === false) {
            return $host !== '';
        }

        $dataRoot = rtrim((string) config('netkeep.caddy_data_path', '/data/caddy'), '/');
        // CertMagic replaces colons in IPv6 certificate storage keys.
        $key = str_replace(':', '-', $host);
        $certificate = "{$dataRoot}/certificates/local/{$key}/{$key}.crt";
        clearstatcache(true, $certificate);

        return is_file($certificate) && filesize($certificate) > 0;
    }

    private function siteContent(?string $canonicalUrl): string
    {
        $host = $this->host($canonicalUrl);
        if (filter_var($host, FILTER_VALIDATE_IP) === false) {
            return '';
        }

        return "http://127.0.0.1:8081 {\n"
            ."\tbind 127.0.0.1\n"
            ."\t@canonical query domain={$host}\n"
            ."\trespond @canonical 200\n"
            ."\trewrite * /internal/caddy/ask\n"
            ."\treverse_proxy http://127.0.0.1:8080\n"
            ."}\n";
    }

    private function globalContent(?string $canonicalUrl): string
    {
        $host = $this->host($canonicalUrl);

        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return "cert_issuer internal\n"
                ."default_sni {$host}\n"
                ."on_demand_tls {\n"
                ."\task http://127.0.0.1:8081\n"
                ."}\n";
        }

        return "cert_issuer acme\n"
            ."cert_issuer internal\n"
            ."on_demand_tls {\n"
            ."\task http://127.0.0.1:8080/internal/caddy/ask\n"
            ."}\n";
    }

    private function caddy(string $action): void
    {
        $process = new Process([
            'frankenphp',
            $action,
            '--config',
            '/etc/frankenphp/Caddyfile',
            '--adapter',
            'caddyfile',
        ]);
        $process->setTimeout(30);
        $process->mustRun();
    }

    private function scheduleReload(?string $canonicalUrl): void
    {
        $host = $this->host($canonicalUrl);
        $command = 'sleep 1; frankenphp reload --config /etc/frankenphp/Caddyfile --adapter caddyfile';
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            $command .= ' && curl --insecure --silent --show-error --max-time 15 https://127.0.0.1:8443/up >/dev/null';
        }

        $process = new Process([
            '/bin/sh',
            '-c',
            "({$command}) >/dev/null 2>&1 &",
        ]);
        $process->setTimeout(5);
        $process->mustRun();
    }

    private function host(?string $canonicalUrl): string
    {
        $host = $canonicalUrl ? (string) parse_url($canonicalUrl, PHP_URL_HOST) : '';

        return strtolower(trim($host, '[]'));
    }
}
