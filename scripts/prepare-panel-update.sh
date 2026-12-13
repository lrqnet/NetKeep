#!/usr/bin/env bash
# Prepare the signed updater on an official v1.0.13 installation. The owner starts the upgrade in the panel.
set -Eeuo pipefail
umask 077

fail() {
    echo "$1" >&2
    exit 1
}

if [[ $# != 1 || ${1:-} != --backup-confirmed ]]; then
    echo 'Create a complete encrypted backup, keep it off this host and verify recovery first.' >&2
    echo 'Drain running tasks, then run this script from the installation directory with --backup-confirmed.' >&2
    exit 2
fi
[[ "$PWD" == "$(pwd -P)" && "$PWD" != / && -f compose.yaml && ! -L compose.yaml ]] ||
    fail 'Use the physical directory containing the official compose.yaml.'
[[ -z "${COMPOSE_FILE:-}${COMPOSE_PROFILES:-}${COMPOSE_ENV_FILES:-}" ]] ||
    fail 'Additional Compose files, profiles and environment files are unsupported.'
for file in {compose,docker-compose}.override.{yml,yaml}; do
    [[ ! -e "$file" && ! -L "$file" ]] || fail 'Compose overrides require the manual upgrade procedure.'
done

project="${COMPOSE_PROJECT_NAME:-netkeep}"
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Invalid Compose project.'
endpoint="${DOCKER_HOST:-}"
if [[ -z "$endpoint" ]]; then
    endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
fi
[[ "$endpoint" == unix:///* ]] || fail 'Use a local Docker Unix socket.'

stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
: > "$stage/empty"
base=https://github.com/lrqnet/NetKeep/releases/download/v1.1.0
identity=https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.1.0
source_hash=de943f1720eb39a0b2a5dafa4f746987015081a925cc1b9fd58c09797b624398
source_app=docker.io/lrqnet/netkeep@sha256:0b2537539629cd2230940172f9a6664c0f4e7a3feca303f123b3c3cd80ebfb0f
source_updater=docker.io/lrqnet/netkeep-updater@sha256:0abe8f9a4a0cd0519db84f3f92454ac62321071dc3402c70105d86b23a8dbf25

digest() {
    sha256sum "$1" | cut -d' ' -f1
}

local_docker() {
    env -i PATH="$PATH" HOME="$HOME" PWD="$PWD" NETKEEP_UPDATER_IMAGE="${override:-}" \
        docker --host "$endpoint" "$@"
}

compose() {
    local_docker compose --project-name "$project" --env-file "$stage/empty" -f compose.yaml "$@"
}

container_id() {
    local service="$1" id labels
    id="$(compose ps -q --no-trunc "$service")" || return 1
    [[ "$id" =~ ^[a-f0-9]{64}$ ]] || return 1
    labels="$(local_docker inspect --format '{{json .Config.Labels}}' "$id")" || return 1
    jq -e --arg project "$project" --arg service "$service" --arg dir "$PWD" '
        .["com.docker.compose.project"] == $project and
        .["com.docker.compose.service"] == $service and
        .["com.docker.compose.project.working_dir"] == $dir and
        .["com.docker.compose.project.config_files"] == ($dir + "/compose.yaml")
    ' <<< "$labels" >/dev/null || return 1
    echo "$id"
}

matches_image() {
    local actual expected
    expected="$(local_docker image inspect --format '{{.Id}}' "$2")" || return 1
    actual="$(local_docker inspect --format '{{.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$1")" || return 1
    [[ "$expected" =~ ^sha256:[0-9a-f]{64}$ && "$actual" == "$expected running healthy" ]]
}

# Exercise the bind mount as the updater's own UID with its actual capabilities.
check_install_access() {
    local_docker exec "$1" /bin/sh -ec '
        test "$NETKEEP_INSTALL_DIR" = "$1"
        test -r "$NETKEEP_INSTALL_DIR/compose.yaml"
        test -w "$NETKEEP_INSTALL_DIR"
        probe="$(mktemp "$NETKEEP_INSTALL_DIR/.netkeep-write.XXXXXXXX")"
        rm -f "$probe"
    ' sh "$PWD" || fail 'The updater needs /bin/sh, read access to compose.yaml and write access to the installation directory.'
}

# Resolve configuration inside the running app, including installations with Laravel config caching.
check_app="$(cat <<'PHP'
require "/app/vendor/autoload.php";
$app = require "/app/bootstrap/app.php";
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$queue = config("netkeep.updates.exchange_path")."/queue";
if (App\Services\ReleaseVersion::normalize(config("netkeep.version")) !== "1.0.13"
    || $app->isDownForMaintenance() || is_file(config("netkeep.restore_inbox")."/.maintenance")
    || !is_readable($queue) || glob($queue."/*.request*") !== []
    || App\Models\UpdateOperation::query()->whereNotIn("status", ["succeeded", "failed"])->exists()) {
    exit(1);
}
PHP
)"

override=''
check_source() {
    local service id
    [[ "$(digest compose.yaml)" == "$source_hash" ]] || fail 'Expected the unmodified v1.0.13 release Compose.'
    app_id="$(container_id app)" || fail 'The app must belong to this Compose installation.'
    matches_image "$app_id" "$source_app" || fail 'Expected the healthy, official v1.0.13 app.'
    for service in worker scheduler; do
        id="$(container_id "$service")" || fail "Cannot identify the $service for this installation."
        matches_image "$id" "$source_app" || fail "Expected the healthy, official v1.0.13 $service."
    done
    compose exec -T app php -r "$check_app" || fail 'Check the source version and resolve pending updates or recovery before proceeding.'
}
check_source
original_app="$app_id"
original_updater="$(container_id updater)" || fail 'Cannot identify the current updater.'

fetch() {
    curl -q --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
        --max-redirs 5 --max-time 60 --max-filesize "$2" --output "$stage/$1" "$base/$1"
    [[ -s "$stage/$1" && "$(wc -c < "$stage/$1")" -le "$2" ]] || fail 'Invalid release artifact size.'
}
for name in update-manifest prepared-manifest; do
    fetch "$name.json" 1048576
    fetch "$name.sigstore.json" 4194304
    cosign verify-blob --bundle "$stage/$name.sigstore.json" --certificate-identity "$identity" \
        --certificate-oidc-issuer https://token.actions.githubusercontent.com "$stage/$name.json"
done
fetch compose.yaml 1048576
public="$stage/update-manifest.json"
prepared="$stage/prepared-manifest.json"
jq -es --arg hash "sha256:$(digest "$stage/compose.yaml")" '
    length == 2 and (.[0] |
        .schema == 1 and .version == "1.1.0" and .minimum_source_version == "1.0.13" and
        .manual_source_majors == [1] and .automatic_eligible == false and .rollback_safe == false and
        .requires_host_steps == true and .compose_sha256 == $hash and
        (.images | length == 4 and (unique | length) == 4)) and
    (.[0] | .requires_host_steps = false) == .[1]
' "$public" "$prepared" >/dev/null || fail 'The signed manifests or Compose digest do not match.'
updater="$(jq -er '.images[] | select(test("^docker[.]io/lrqnet/netkeep-updater@sha256:[0-9a-f]{64}\\z"))' "$prepared")"
[[ "$updater" != *$'\n'* && "$updater" != "$source_updater" ]] || fail 'Expected one new updater digest.'
local_docker compose --env-file "$stage/empty" --profile '*' -f "$stage/compose.yaml" config --format json |
    jq -e --arg updater "$updater" --slurpfile signed "$prepared" '
        .services.updater.image == $updater and
        ([.services[].image] | unique) == ($signed[0].images | sort)
    ' >/dev/null || fail 'Unexpected Compose images.'

# Bind the legacy release feed to the exact artifacts verified above.
feed="$stage/prepared-releases.json"
fetch prepared-releases.json 2097152
assets="$(for name in compose.yaml prepared-manifest.json prepared-manifest.sigstore.json; do
    jq -n --arg url "$base/$name" --arg digest "sha256:$(digest "$stage/$name")" \
        --argjson size "$(wc -c < "$stage/$name")" '{browser_download_url:$url, digest:$digest, size:$size}'
done | jq -sc '.[0].name="compose.yaml" | .[1].name="update-manifest.json" |
    .[2].name="update-manifest.sigstore.json" | sort_by(.name)')"
jq -es --argjson expected "$assets" '
    length == 1 and (.[0] | type == "array" and length == 1 and (.[0] |
        .tag_name == "v1.1.0" and .draft == false and .prerelease == false and
        .html_url == "https://github.com/lrqnet/NetKeep/releases/tag/v1.1.0" and
        (.assets | map({name,browser_download_url,digest,size}) | sort_by(.name)) == $expected))
' "$feed" >/dev/null || fail 'The prepared release feed does not match the signed artifacts.'

if ! matches_image "$original_updater" "$updater" 2>/dev/null; then
    matches_image "$original_updater" "$source_updater" || fail 'Unexpected current updater image or health.'
    check_install_access "$original_updater"
    local_docker pull "$updater"
    check_source
    [[ "$app_id" == "$original_app" && "$(container_id updater)" == "$original_updater" ]] || fail 'Installation changed during preparation.'
    override="$updater" compose up -d --no-deps --no-build --pull never --wait --wait-timeout 150 updater
    [[ "$(container_id updater)" != "$original_updater" ]] || fail 'Updater was not replaced.'
fi
current="$(container_id updater)" || fail 'Cannot identify the prepared updater.'
matches_image "$current" "$updater" || fail 'The running updater does not match the signed release.'
check_install_access "$current"
local_docker exec "$current" /usr/local/bin/netkeep-updater healthcheck || fail 'Updater heartbeat is missing or stale.'
check_source
[[ "$app_id" == "$original_app" ]] || fail 'The app changed during preparation.'

discover="$(cat <<'PHP'
if (!app(App\Services\UpdaterHeartbeatService::class)->status()["online"]) {
    exit(1);
}
config(["netkeep.updates.releases_url" => getenv("NETKEEP_RELEASES_URL")]);
$expected = [$argv[1], $argv[2]];
// Always retrieve both approved objects, even when the last discovery used this feed.
Illuminate\Support\Facades\Http::globalRequestMiddleware(fn ($request) => $request->withoutHeader("If-None-Match"));
Illuminate\Support\Facades\Http::globalResponseMiddleware(function ($response) use (&$expected) {
    if ($response->getStatusCode() < 300 || $response->getStatusCode() >= 400) {
        if ($response->getStatusCode() !== 200 || array_shift($expected) !== hash("sha256", (string) $response->getBody())) {
            throw new RuntimeException("unexpected_release_response");
        }
    }
    return $response;
});
$state = app(App\Services\ReleaseDiscoveryService::class)->check(true);
if ($expected !== [] || $state->status !== "available" || $state->available_version !== "1.1.0"
    || !$state->manual_eligible || $state->automatic_eligible || $state->rollback_safe || $state->requires_host_steps) {
    exit(1);
}
PHP
)"
compose exec -T -e "NETKEEP_RELEASES_URL=$base/prepared-releases.json" app php -r "$check_app
$discover" -- "$(digest "$feed")" "$(digest "$prepared")" || fail 'Release discovery failed. Do not start the update.'
echo 'Updater prepared. Open Updates as owner and choose Update now. Do not check again first.'
echo 'If release discovery refreshes before you start, repeat this preparation.'
