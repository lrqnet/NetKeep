#!/usr/bin/env bash
# Exercise orchestration against local stubs. No Docker daemon or registry is used.
set -Eeuo pipefail
umask 077
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf -- "$fixture"' EXIT
mkdir "$fixture/bin" "$fixture/source"
export HOME="$fixture" PATH="$fixture/bin:$PATH"
export NETKEEP_REHEARSAL_APP_ID="sha256:$(printf '%064d' 4)"
export NETKEEP_REHEARSAL_OXIDIZED_ID="sha256:$(printf '%064d' 5)"
export NETKEEP_DISPOSABLE_REHEARSAL=yes
export APP_KEY=must-not-be-forwarded
source_version="$(jq -r .minimum_source_version "$root/.github/release-policy.json")"
# Only the v1.0.13 source shipped PostgreSQL 18.4. Later sources use 18.7 or newer.
# The stub reads it from HOME because the manifest check runs Docker with a clean environment.
source_pg="postgres:18.7-bookworm@sha256:$(printf '%064d' 6)"
if [[ "$source_version" == 1.0.13 ]]; then
    source_pg="postgres:18.4-bookworm@sha256:$(printf '%064d' 6)"
fi
echo "$source_pg" > "$fixture/source-pg"
cat > "$fixture/bin/cosign" <<'MOCK'
#!/bin/bash
[[ "$1" == verify-blob && "$2" == --trusted-root && "$3" == */docker/updater/trusted_root.json && -s "$3" && "$4" == --bundle ]]
MOCK
cat > "$fixture/bin/docker" <<'MOCK'
#!/bin/bash
set -Eeuo pipefail
[[ -z "${APP_KEY:-}" ]]
if [[ "$1" == context ]]; then
    echo unix:///fixture.sock
    exit 0
fi
if [[ "$1" == --host ]]; then
    [[ "$2" == unix:///fixture.sock ]]
    shift 2
fi
case "$1" in
    image)
        case "${!#}" in
            netkeep-rehearsal-app:local) printf 'sha256:%064d\n' 4 ;;
            netkeep-rehearsal-oxidized:local) printf 'sha256:%064d\n' 5 ;;
            *) echo "${!#}" ;;
        esac
        exit 0 ;;
    volume|network|ps) exit 0 ;;
    compose) shift ;;
    *) exit 1 ;;
esac
while [[ "$1" == --* ]]; do
    case "$1" in
        --project-name) project="$2" ;;
        --file) file="$2" ;;
    esac
    shift 2
done
signed="docker.io/lrqnet/netkeep@sha256:$(printf '%064d' 3)"
engine="docker.io/lrqnet/netkeep-oxidized@sha256:$(printf '%064d' 7)"
updater="docker.io/lrqnet/netkeep-updater@sha256:$(printf '%064d' 8)"
pg="postgres:18.7-bookworm@sha256:$(printf '%064d' 6)"
if [[ "$file" == */source/compose.yaml ]]; then
    pg="$(cat "$HOME/source-pg")"
fi
case "$1" in
    config)
        case "$2" in
            --images) jq -r '.services[].image' "$file" ;;
            --format)
                jq -n --arg name "$project" --arg app "${NETKEEP_IMAGE:-$signed}" \
                    --arg engine "${NETKEEP_OXIDIZED_IMAGE:-$engine}" --arg pg "$pg" --arg updater "$updater" \
                    '{name: $name, services: {
                        app: {image: $app, ports: [{host_ip:"127.0.0.1"}]},
                        init: {image:$app}, "database-init": {image:$app}, recovery: {image:$app},
                        worker: {image:$app}, scheduler: {image:$app},
                        postgres: {image: $pg}, oxidized: {image: $engine}, sandbox: {image:$engine},
                        updater: {image:$updater, volumes: [{type:"bind"}]}
                    } + (if ($pg | startswith("postgres:18.4-")) then {} else {
                        "backup-worker": {image:$app}, "notification-worker": {image:$app}
                    } end), volumes: {db:{name:($name+"_db")}}, networks:{edge:{name:($name+"_edge")}}}' ;;
            --quiet)
                jq -e '(.services.updater == null) and (.services.app.ports == null) and
                    .networks.edge.internal' "$file" >/dev/null ;;
            *) exit 1 ;;
        esac ;;
    up|run)
        [[ "$*" == *"--pull never"* ]]
        if [[ "$file" == */target.json ]]; then
            jq -e '(.services.app.image == "sha256:'"$(printf '%064d' 4)"'") and
                (.services.oxidized.image == "sha256:'"$(printf '%064d' 5)"'")' "$file" >/dev/null
        fi
        if [[ "$1" == run ]]; then
            [[ "$*" == *minimum_copies* && "$*" == *encrypted_fixture_read_failed* ]]
            [[ "$*" == *fixture_device_site_mismatch* && "$*" == *fixture_history_mismatch* ]]
            [[ "$*" == *fixture_configuration_mismatch* && "$*" == *GitHistory* && "$*" == *fsck* ]]
            [[ "$*" == *'GIT_ALLOW_PROTOCOL= '* && "$*" == *'"enabled" => false'* ]]
            echo "${file##*/} ${@: -2}" >> "$HOME/trace"
            if [[ -f "$HOME/fail" && "${!#}" == "$(cat "$HOME/fail")" ]]; then
                exit 7
            fi
        fi ;;
    down) [[ "$*" == *"--volumes"* ]] && echo "cleanup ${file##*/}" >> "$HOME/trace" ;;
    ps|stop) ;;
    *) exit 1 ;;
esac
MOCK
chmod +x "$fixture/bin/"*
[[ "$(command -v docker)" == "$fixture/bin/docker" && "$(command -v cosign)" == "$fixture/bin/cosign" ]]
script="$root/scripts/rehearse-update.sh"
bash "$script" --check
[[ ! -f "$fixture/trace" ]]
echo fixture > "$fixture/source/compose.yaml"
: > "$fixture/source/update-manifest.sigstore.json"
jq -n --arg version "$source_version" \
    --arg hash "sha256:$(shasum -a 256 "$fixture/source/compose.yaml" | cut -d' ' -f1)" \
    --arg app "docker.io/lrqnet/netkeep@sha256:$(printf '%064d' 3)" \
    --arg engine "docker.io/lrqnet/netkeep-oxidized@sha256:$(printf '%064d' 7)" \
    --arg updater "docker.io/lrqnet/netkeep-updater@sha256:$(printf '%064d' 8)" \
    --arg pg "$source_pg" \
    '{schema:1, version:$version, compose_sha256:$hash, images:[$app,$engine,$updater,$pg]}' > "$fixture/source/update-manifest.json"

if NETKEEP_REHEARSAL_APP_ID="sha256:$(printf '%064d' 9)" bash "$script" "$fixture/source" --local >/dev/null 2>&1; then
    echo 'Unexpected image was accepted.' >&2
    exit 1
fi
[[ ! -f "$fixture/trace" ]]
bash "$script" "$fixture/source" --local >/dev/null
diff -u - "$fixture/trace" <<'TRACE'
source.json seed before
target.json before migrated
source.json migrated recovered
target.json recovered verified
cleanup target.json
cleanup source.json
TRACE

: > "$fixture/trace"
echo recovered > "$fixture/fail"
if bash "$script" "$fixture/source" --local >/dev/null; then
    echo 'Old-image read/write failure was ignored.' >&2
    exit 1
fi
diff -u - "$fixture/trace" <<'TRACE'
source.json seed before
target.json before migrated
source.json migrated recovered
cleanup target.json
cleanup source.json
TRACE

: > "$fixture/trace"
echo verified > "$fixture/fail"
if bash "$script" "$fixture/source" --local >/dev/null; then
    echo 'Final history verification failure was ignored.' >&2
    exit 1
fi
diff -u - "$fixture/trace" <<'TRACE'
source.json seed before
target.json before migrated
source.json migrated recovered
target.json recovered verified
cleanup target.json
cleanup source.json
TRACE
echo 'Rehearsal orchestration checks passed.'
