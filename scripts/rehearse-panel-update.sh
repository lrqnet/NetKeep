#!/usr/bin/env bash
# Run only on a disposable local Docker host. The official updater mounts its socket.
set -Eeuo pipefail
umask 077
if [[ $# != 1 || "${NETKEEP_DISPOSABLE_REHEARSAL:-}" != yes ]]; then
    echo 'Usage: NETKEEP_DISPOSABLE_REHEARSAL=yes bash scripts/rehearse-panel-update.sh SOURCE_DIR' >&2
    exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
source_dir="$(cd "$1" && pwd -P)"
policy="$root/.github/release-policy.json"
source_version="$(jq -er '.validated_source_version' "$policy")"
target="$(jq -er '.version' "$policy")"
prepare="$(jq -r '.requires_host_steps' "$policy")"
(cd "$root" && sh scripts/release-policy.sh "$target" >/dev/null)
[[ "$prepare" == false || "$source_version:$target" == 1.0.13:1.1.0 ]]
endpoint="${DOCKER_HOST:-}"
if [[ -z "$endpoint" ]]; then
    endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
fi
[[ "$endpoint" == "unix://$HOME/.docker/run/docker.sock" || "$endpoint" == unix:///var/run/docker.sock ]]
[[ -S "${endpoint#unix://}" ]]
project="netkeep-rehearsal-btn-$(openssl rand -hex 8)"
[[ "$project" =~ ^netkeep-rehearsal-btn-[a-f0-9]{16}$ ]]
work="$(mktemp -d "$HOME/.netkeep-panel.XXXXXXXXXX")"
work="$(cd "$work" && pwd -P)"
started=false
local_docker() {
    env -i PATH="$PATH" HOME="$HOME" PWD="$PWD" DOCKER_HOST="$endpoint" COMPOSE_DISABLE_ENV_FILE=1 \
        COMPOSE_PROJECT_NAME="$project" NETKEEP_BIND_IP=127.0.0.1 NETKEEP_HTTP_PORT="$http" \
        NETKEEP_HTTPS_PORT="$https" "$@"
}
compose_file() {
    local file="$1"
    shift
    local_docker docker compose --project-name "$project" --project-directory "$PWD" -f "$file" "$@"
}
compose() { compose_file "$PWD/compose.yaml" "$@"; }

empty_project() {
    local resources
    resources="$(local_docker docker ps -aq --filter "label=com.docker.compose.project=$project" &&
        local_docker docker volume ls -q --filter "name=$project" &&
        local_docker docker network ls -q --filter "name=$project")" || return 1
    [[ -z "$resources" ]]
}
remove_project() {
    local ids id dir file
    ids="$(local_docker docker ps -aq --filter "label=com.docker.compose.project=$project")" || return 1
    for id in $ids; do
        dir="$(local_docker docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")" || return 1
        [[ "$dir" == "$work/install" ]] || return 1
    done
    # Never use a file in the writable installation mount for teardown.
    for file in "$work/target/compose.yaml" "$work/source/compose.yaml"; do
        compose_file "$file" down --remove-orphans --volumes --timeout 30 || return 1
    done
    empty_project
}
cleanup() {
    if [[ "$started" == true ]] && ! remove_project; then
        echo "Cleanup incomplete. Inspect $project and $work." >&2
        exit 1
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir "$work/source" "$work/target" "$work/install"
cd "$work/install"
python3 - <<'PY' > "$work/ports"
import socket
ports = [socket.socket() for _ in range(2)]
for port in ports:
    port.bind(("127.0.0.1", 0))
print(*(port.getsockname()[1] for port in ports))
PY
read -r http https < "$work/ports"

verify_release() {
    local dir="$1" version="$2"
    bash "$root/scripts/release-manifest.sh" verify "$version" "$dir" "$endpoint"
    compose_file "$dir/compose.yaml" --profile '*' config --format json |
        jq -e --arg p "$project" --arg path "$PWD" --arg http "$http" --arg https "$https" '
        .name == $p and
        all(.networks[], .volumes[]; .external != true and ((.driver_opts // {}) | length == 0) and
            (.name | startswith($p + "_"))) and
        all(.services | to_entries[];
            .value.container_name == null and .value.privileged != true and
            (.value.network_mode == null or .value.network_mode == "none") and
            (.key == "app" or (.value.ports // [] | length) == 0) and
            (.key == "updater" or all(.value.volumes[]?; .type == "volume"))) and
        .services.updater.network_mode == "none" and
        .services.updater.environment.NETKEEP_COMPOSE_PROJECT == $p and
        .services.updater.environment.NETKEEP_INSTALL_DIR == $path and
        all(.services.updater.volumes[]?; .type == "volume" or
            (.source == .target and (.source == "/var/run/docker.sock" or .source == $path))) and
        ([.services.app.ports[] | [.target, .host_ip, (.published|tostring), .protocol]] | sort) ==
            [[8080,"127.0.0.1",$http,"tcp"], [8443,"127.0.0.1",$https,"tcp"]]
    ' >/dev/null
}
for file in compose.yaml update-manifest.json update-manifest.sigstore.json; do
    [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]]
    cp "$source_dir/$file" "$work/source/"
    curl -q --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
        --max-time 60 --max-filesize 4194304 -o "$work/target/$file" \
        "https://github.com/lrqnet/NetKeep/releases/download/v$target/$file"
done
verify_release "$work/source" "$source_version"
verify_release "$work/target" "$target"
if [[ "$source_version" == 1.0.13 ]]; then
    [[ "$(shasum -a 256 "$work/source/compose.yaml" | cut -d' ' -f1)" == de943f1720eb39a0b2a5dafa4f746987015081a925cc1b9fd58c09797b624398 ]]
fi
cp "$work/source/compose.yaml" compose.yaml
chmod 644 compose.yaml

check_ports() {
    local id
    id="$(compose ps -q app)"
    local_docker docker inspect --format '{{json .NetworkSettings.Ports}}' "$id" |
        jq -e --arg http "$http" --arg https "$https" '
            with_entries(select(.value != null)) ==
            {"8080/tcp":[{"HostIp":"127.0.0.1","HostPort":$http}],
             "8443/tcp":[{"HostIp":"127.0.0.1","HostPort":$https}]}' >/dev/null
}
probe() {
    compose exec -T -e NETKEEP_DISPOSABLE_REHEARSAL=yes -e GIT_CONFIG_NOSYSTEM=1 \
        -e GIT_CONFIG_GLOBAL=/dev/null -e GIT_ALLOW_PROTOCOL= app php -r \
        "$(tail -n +2 "$root/scripts/panel-rehearsal.php")" -- "$1" "$source_version" "$target"
}
browser() {
    LAB_SOURCE="$source_version" LAB_TARGET="$target" LAB_MODE="$1" LAB_SKIP_CHECK="$2" \
        LAB_URL="http://127.0.0.1:$http" LAB_EMAIL=owner@update.test LAB_PASSWORD="$(head -1 "$work/credentials")" \
        node "$root/scripts/test-update-button.cjs"
}

echo "Rehearsing $source_version -> $target in $project"
for dir in "$work/source" "$work/target"; do
    compose_file "$dir/compose.yaml" pull --quiet
done
empty_project
started=true
compose up -d --wait --wait-timeout 360 --no-build --pull never
check_ports
openssl rand -hex 29 > "$work/credentials"
openssl rand -hex 32 >> "$work/credentials"
checksum="$(probe seed < "$work/credentials")"
[[ "$checksum" =~ ^[a-f0-9]{64}$ ]]
probe export > "$work/backup.nkb"
[[ "$(shasum -a 256 "$work/backup.nkb" | cut -d' ' -f1)" == "$checksum" ]]
if [[ "$prepare" == true ]]; then
    browser blocked 0
    local_docker bash "$root/scripts/prepare-panel-update.sh" --backup-confirmed
    check_ports
    cmp "$work/source/compose.yaml" compose.yaml
    skip=1
else
    skip=0
fi
before="$(compose ps -q updater)"
[[ -n "$before" ]]
browser wait "$skip"
cmp "$work/target/compose.yaml" compose.yaml
check_ports
after="$(compose ps -q updater)"
[[ -n "$after" && "$before" != "$after" ]]
compose exec -T updater /usr/local/bin/netkeep-updater healthcheck
[[ "$(probe verify)" == "$checksum" ]]
echo 'Panel update, ports, updater, data, Git history, encrypted backup and recovery snapshot verified.'
