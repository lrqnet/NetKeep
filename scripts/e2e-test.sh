#!/usr/bin/env bash
set -Eeuo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
project="${NETKEEP_E2E_PROJECT:-netkeep-e2e}"
mode="${1:-chromium}"

cd "$root"

if [[ ! "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
    echo 'Invalid Compose project name.' >&2
    exit 2
fi

# Keep local deployment profiles and mail credentials out of the test stack.
export COMPOSE_DISABLE_ENV_FILE=true COMPOSE_PROFILES=''
export MAIL_MAILER=log MAIL_HOST=127.0.0.1 MAIL_USERNAME='' MAIL_PASSWORD=''
export MAIL_FROM_ADDRESS=hello@example.com MAIL_FROM_NAME=NetKeep
export RESEND_API_KEY='' SENDGRID_API_KEY='' MANDRILL_API_KEY=''
export NETKEEP_LAB_PANOS_API=false NETKEEP_LAB_PANOS_API_IPS=''
export NETKEEP_BIND_IP=127.0.0.1
export NETKEEP_HTTP_PORT="${NETKEEP_E2E_HTTP_PORT:-18081}"
export NETKEEP_HTTPS_PORT="${NETKEEP_E2E_HTTPS_PORT:-18444}"
export NETKEEP_E2E_BOOTSTRAP_URL="http://127.0.0.1:${NETKEEP_HTTP_PORT}"
export NETKEEP_E2E_BASE_URL="https://127.0.0.1:${NETKEEP_HTTPS_PORT}"
export NETKEEP_E2E_DEVICE_IP="${NETKEEP_E2E_DEVICE_IP:-10.254.250.10}"
export NETKEEP_E2E_DEVICE_SUBNET="${NETKEEP_E2E_DEVICE_SUBNET:-10.254.250.0/24}"
export NETKEEP_IMAGE="${NETKEEP_E2E_IMAGE:-netkeep:e2e}"
export NETKEEP_OXIDIZED_IMAGE="${NETKEEP_E2E_OXIDIZED_IMAGE:-netkeep-oxidized:e2e}"
export NETKEEP_UPDATER_IMAGE="${NETKEEP_E2E_UPDATER_IMAGE:-netkeep-updater:e2e}"

compose=(
    docker compose
    --project-name "$project"
    --file compose.yaml
    --file compose.dev.yaml
    --file compose.e2e.yaml
)

run_restore_drill() (
    set -euo pipefail
    umask 077
    local project_app database database_image folder
    [[ "$NETKEEP_E2E_DRILL_IMAGE_ID" =~ ^sha256:[0-9a-f]{64}$ ]]
    project_app="$("${compose[@]}" ps -q app)"
    database="$("${compose[@]}" ps -q postgres)"
    # The drill is pinned to the local daemon, even when Compose has a custom context.
    [[ "$project_app" =~ ^[0-9a-f]{64}$ && "$database" =~ ^[0-9a-f]{64}$ ]]
    database_image="$(docker --host unix:///var/run/docker.sock inspect --format '{{.Image}}' "$database")"
    [[ "$database_image" =~ ^sha256:[0-9a-f]{64}$ ]]
    folder="$(mktemp -d /tmp/netkeep-e2e-drill.XXXXXXXX)"
    trap 'rm -rf -- "$folder"' EXIT
    # Read from the running container so this also works with a tmpfs inbox.
    read_fixture() {
        docker --host unix:///var/run/docker.sock exec "$project_app" sh -ec \
            'test -f "$1" && test ! -L "$1" && exec cat "$1"' sh "/var/lib/netkeep/restore-inbox/$1"
    }
    read_fixture e2e-s3-backup.nkb > "$folder/input.nkb"
    read_fixture e2e-s3-password > "$folder/password"
    [[ -s "$folder/input.nkb" && -s "$folder/password" ]]
    # Only the encrypted fixture is mounted for UID 20000. The host directory remains private.
    chmod 0444 "$folder/input.nkb"
    chmod 0600 "$folder/password"
    python3 scripts/restore-drill.py --archive "$folder/input.nkb" --password-file "$folder/password" \
        --app-image "$NETKEEP_E2E_DRILL_IMAGE_ID" --postgres-image "$database_image" > "$folder/result.json"
    "${compose[@]}" exec --no-TTY app php artisan netkeep:restore-drill-import < "$folder/result.json"
)

wait_for_healthy() {
    local service="$1"
    local attempts="${2:-60}"
    local container=''
    local status=''

    for _ in $(seq 1 "$attempts"); do
        container="$("${compose[@]}" ps --quiet "$service")"
        if [[ -n "$container" ]]; then
            status="$(
                docker inspect \
                    --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
                    "$container" 2>/dev/null || true
            )"
            if [[ "$status" == 'healthy' || "$status" == 'running' ]]; then
                return 0
            fi
            if [[ "$status" == 'dead' || "$status" == 'exited' ]]; then
                break
            fi
        fi
        sleep 2
    done

    "${compose[@]}" ps "$service"
    "${compose[@]}" logs --no-color --tail 150 "$service"
    return 1
}

wait_for_https() {
    local attempts="${1:-30}"

    for _ in $(seq 1 "$attempts"); do
        if curl \
            --fail \
            --insecure \
            --max-time 5 \
            --silent \
            --show-error \
            "${NETKEEP_E2E_BASE_URL}/up" >/dev/null; then
            return 0
        fi
        sleep 2
    done

    "${compose[@]}" ps app
    "${compose[@]}" logs --no-color --tail 150 app
    return 1
}

# Reject collisions before any mutation, including stopped installations.
containers="$(docker ps -aq --filter "label=com.docker.compose.project=$project")"
volumes="$(docker volume ls -q --filter "name=^${project}_")"
networks="$(docker network ls -q --filter "name=^${project}_")"
if [[ -n "$containers" || -n "$volumes" || -n "$networks" ]]; then
    echo "Compose project $project is already in use. Choose a fresh NETKEEP_E2E_PROJECT." >&2
    exit 1
fi
if [[ "${NETKEEP_E2E_BUILD:-true}" == 'false' ]]; then
    "${compose[@]}" up --detach --no-build --wait
else
    "${compose[@]}" up --detach --build --wait
fi

"${compose[@]}" exec --no-TTY app php artisan config:clear
"${compose[@]}" exec --no-TTY app php artisan migrate:status --no-ansi
"${compose[@]}" exec --no-TTY app php artisan optimize

export NETKEEP_INSTALLATION_TOKEN
NETKEEP_INSTALLATION_TOKEN="$("${compose[@]}" exec --no-TTY app php artisan netkeep:installation-token)"

npx playwright test --project=setup
"${compose[@]}" restart app
wait_for_healthy app
wait_for_https

export NETKEEP_E2E_RUNTIME=true
if [[ "$mode" == "all" ]]; then
    npm run test:e2e:all -- --no-deps --project=update-runtime
else
    npm run test:e2e:chromium -- --no-deps --project=update-runtime
fi

diagnostic_status="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT status FROM collection_runs WHERE trigger = 'diagnostic' ORDER BY id DESC LIMIT 1"
)"
artifact_path="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT a.encrypted_path FROM collection_run_artifacts a JOIN collection_runs r ON r.id = a.collection_run_id WHERE r.trigger = 'diagnostic' ORDER BY r.id DESC LIMIT 1"
)"

test "$diagnostic_status" = 'succeeded'
[[ "$artifact_path" =~ ^[0-9a-f-]{36}\.trace$ ]]
"${compose[@]}" exec --no-TTY app \
    sh -c 'test -f "/app/storage/app/private/collection-traces/$1" && ! grep -a -q "NETKEEP-E2E" "/app/storage/app/private/collection-traces/$1"' \
    sh "$artifact_path"

sandbox_clean=''
for _ in $(seq 1 15); do
    sandbox_clean="$(
        "${compose[@]}" exec --no-TTY sandbox \
            sh -c 'find /run/netkeep-diagnostics -mindepth 1 \( -type f -o -type l \) -print -quit'
    )"
    if [[ -z "$sandbox_clean" ]]; then
        break
    fi
    sleep 2
done

test -z "$sandbox_clean"
"${compose[@]}" exec --no-TTY sandbox \
    sh -c 'test ! -e /run/netkeep-diagnostics/repository'
"${compose[@]}" exec --no-TTY sandbox \
    sh -c '! grep -R -a -q "NETKEEP-E2E" /home/oxidized/.config/oxidized 2>/dev/null'

collection_status=''
for _ in $(seq 1 45); do
    collection_status="$(
        "${compose[@]}" exec --no-TTY postgres \
            psql -U netkeep_admin -d netkeep -tAc \
            "SELECT status FROM collection_runs ORDER BY id DESC LIMIT 1"
    )"
    if [[ "$collection_status" == 'succeeded' ]]; then
        break
    fi
    sleep 2
done

test "$collection_status" = 'succeeded'
collection_latency="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT GREATEST(EXTRACT(EPOCH FROM (started_at - created_at)), EXTRACT(EPOCH FROM (finished_at - started_at)))::int FROM collection_runs ORDER BY id DESC LIMIT 1"
)"
test "$collection_latency" -lt 30

device_uuid="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT uuid FROM devices WHERE name = 'E2E Router'"
)"

test -n "$device_uuid"
"${compose[@]}" exec --no-TTY oxidized \
    git -C /home/oxidized/.config/oxidized/repository \
    show "HEAD:default/$device_uuid" |
    grep -q 'hostname NETKEEP-E2E'

"${compose[@]}" exec --no-TTY app php artisan test --testsuite=Integration
if [[ -n "${NETKEEP_E2E_DRILL_IMAGE_ID:-}" ]]; then
    run_restore_drill
fi

prepare_output="$(
    "${compose[@]}" --profile recovery run --rm --no-deps recovery \
        php artisan netkeep:restore prepare \
        /var/lib/netkeep/restore-inbox/e2e-s3-backup.nkb \
        --password-file=/var/lib/netkeep/restore-inbox/e2e-s3-password
)"
operation="$(
    sed -n 's/^Restore prepared: //p' <<<"$prepare_output"
)"

if [[ ! "$operation" =~ ^[0-9a-f-]{36}$ ]]; then
    printf '%s\n' "$prepare_output"
    exit 1
fi

"${compose[@]}" --profile recovery run --rm --no-deps recovery \
    php artisan netkeep:restore apply --operation="$operation" --force
"${compose[@]}" restart app
wait_for_healthy app
"${compose[@]}" --profile recovery run --rm --no-deps recovery \
    php artisan netkeep:restore finalize --operation="$operation" --force
"${compose[@]}" restart oxidized sandbox
wait_for_healthy oxidized
wait_for_healthy sandbox
"${compose[@]}" restart worker backup-worker notification-worker scheduler
wait_for_healthy worker
wait_for_healthy backup-worker
wait_for_healthy notification-worker
wait_for_healthy scheduler

preserved="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT COUNT(*) FROM sites WHERE name = 'E2E preserved site'"
)"
transient="$(
    "${compose[@]}" exec --no-TTY postgres \
        psql -U netkeep_admin -d netkeep -tAc \
        "SELECT COUNT(*) FROM sites WHERE name = 'E2E transient site'"
)"

test "$preserved" = '1'
test "$transient" = '0'
"${compose[@]}" exec --no-TTY oxidized \
    git -C /home/oxidized/.config/oxidized/repository \
    show "HEAD:default/$device_uuid" |
    grep -q 'hostname NETKEEP-E2E'

# Read the whole log first: with pipefail, grep -q closing the pipe early would hide a match.
scheduler_logs="$("${compose[@]}" logs --no-color scheduler)"
if grep -q 'failed with exit code' <<<"$scheduler_logs"; then
    printf '%s\n' "$scheduler_logs"
    exit 1
fi

"${compose[@]}" ps
