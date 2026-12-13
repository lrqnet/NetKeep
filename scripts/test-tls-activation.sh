#!/usr/bin/env bash
set -euo pipefail

image="${1:?Provide a local NetKeep production image}"
for host in 127.0.0.1 '[2001:db8::10]'; do
    docker run --rm --interactive --pull never --network none --read-only \
        --user 20000:20000 --cap-drop ALL --security-opt no-new-privileges \
        --memory 512m --pids-limit 192 --no-healthcheck \
        --tmpfs /tmp:rw,noexec,nosuid,nodev,size=32m \
        --tmpfs /data:rw,noexec,nosuid,nodev,size=32m,uid=20000,gid=20000 \
        --tmpfs /config:rw,noexec,nosuid,nodev,size=32m,uid=20000,gid=20000 \
        --tmpfs /app/bootstrap/cache:rw,noexec,nosuid,nodev,size=16m,uid=20000,gid=20000 \
        --tmpfs /app/storage:rw,noexec,nosuid,nodev,size=32m,uid=20000,gid=20000 \
        --env "TEST_HOST=$host" --env DB_CONNECTION=sqlite --env DB_DATABASE=:memory: \
        --env CACHE_STORE=array --env SESSION_DRIVER=array --env QUEUE_CONNECTION=null \
        --env MAIL_MAILER=array --env LOG_CHANNEL=null --entrypoint /bin/sh "$image" -eu -s <<'SH'
test ! -f /app/.env && test ! -f /run/netkeep-secrets/app.env || exit 1
umask 077
export APP_KEY="base64:$(openssl rand -base64 32)"
mkdir -p /app/storage/framework/views /app/storage/logs
php artisan netkeep:caddy-configure
frankenphp run --config /etc/frankenphp/Caddyfile >/tmp/caddy.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
curl --silent --show-error --fail --retry 30 --retry-connrefused --retry-delay 1 \
    --max-time 5 --output /dev/null http://127.0.0.1:8080/up
php <<'PHP'
<?php
require '/app/vendor/autoload.php';
$app = require '/app/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$tls = app(App\Services\CaddyTlsConfigService::class);
$url = 'https://'.getenv('TEST_HOST').':8443';
if ($tls->isReady($url) || ! $tls->configure($url)) {
    exit(1);
}
// A client handshake must not be needed to leave the activation screen.
for ($i = 0; $i < 45; $i++) {
    if ($tls->isReady($url)) {
        exit(0);
    }
    sleep(1);
}
exit(1);
PHP
curl --silent --show-error --fail --max-time 15 --output /dev/null \
    --cacert /data/caddy/pki/authorities/local/root.crt \
    --connect-to "$TEST_HOST:8443:127.0.0.1:8443" "https://$TEST_HOST:8443/up"
echo "Verified automatic activation and certificate for $TEST_HOST."
SH
done
