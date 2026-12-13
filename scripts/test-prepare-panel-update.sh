#!/usr/bin/env bash
# Exercise the host transition without a Docker daemon, network access or signing keys.
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
script="$root/scripts/prepare-panel-update.sh"
fixture="$root/tests/Fixtures/release/v1.0.13/update-manifest.json"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
work="$(cd "$work" && pwd -P)"
mkdir "$work/bin" "$work/installation"
cd "$work/installation"
printf 'official\n' > compose.yaml
printf 'untouched\n' > .env
cp "$fixture" "$work/legacy"
ln -s "$(command -v sha256sum)" "$work/bin/real_sha256sum"
cat > "$work/bin/sha256sum" <<'STUB'
#!/usr/bin/env bash
set -eu
if [[ "$1" == compose.yaml && "$(cat "$1")" == official ]]; then
    jq -r '.compose_sha256 | split(":")[1]' "$HOME/legacy"
else
    exec real_sha256sum "$@"
fi
STUB
cat > "$work/bin/curl" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1" == -q && "$2" == --proto && "$3" == =https && "$4" == --proto-redir && "$5" == =https ]] || exit 1
while [[ "$1" != --output ]]; do shift; done
file="${2##*/}"
[[ "$3" == "https://github.com/lrqnet/NetKeep/releases/download/v1.1.0/$file" ]] || exit 1
cp "$HOME/$file" "$2"
STUB
cat > "$work/bin/cosign" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$1" == verify-blob && "$2" == --bundle && "$3" == "${8%.json}.sigstore.json" ]] || exit 1
[[ "$4" == --certificate-identity && "$5" == https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.1.0 ]] || exit 1
[[ "$6" == --certificate-oidc-issuer && "$7" == https://token.actions.githubusercontent.com ]] || exit 1
[[ "$(cat "$3")" == verified && -s "$8" ]] || exit 1
echo "${8##*/}" >> "$HOME/verified"
STUB
cat > "$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
if [[ "$1" == context ]]; then
    [[ "$2" == inspect ]] || exit 1
    echo unix:///offline.sock
    exit 0
fi
[[ "$1" == --host && "$2" == unix:///offline.sock ]] || exit 1
shift 2
mode="$(cat "$HOME/mode")"
new="$(cat "$HOME/updater")"
app="$(printf '%064d' 1)"
old="$(printf '%064d' 2)"
agent="$(printf '%064d' 3)"
worker="$(printf '%064d' 5)"
scheduler="$(printf '%064d' 6)"
case "$1" in
    inspect)
        [[ "$2" == --format ]] || exit 1
        case "$4" in
            "$app") service=app; image=1 ;;
            "$old") service=updater; image=2 ;;
            "$agent") service=updater; image=3; if [[ "$mode" == wrong-id ]]; then image=4; fi ;;
            "$worker") service=worker; image=1 ;;
            "$scheduler") service=scheduler; image=1 ;;
            *) exit 1 ;;
        esac
        if [[ "$3" == *Labels* ]]; then
            dir="$PWD"
            if [[ "$mode" == foreign ]]; then dir=/foreign; fi
            jq -n --arg service "$service" --arg dir "$dir" '{
                "com.docker.compose.project":"netkeep","com.docker.compose.service":$service,
                "com.docker.compose.project.working_dir":$dir,
                "com.docker.compose.project.config_files":($dir + "/compose.yaml")}'
        elif [[ "$mode" == "$service-unhealthy" ]]; then
            printf 'sha256:%064d running unhealthy\n' "$image"
        else
            printf 'sha256:%064d running healthy\n' "$image"
        fi ;;
    image)
        [[ "$2" == inspect && "$3" == --format && "$4" == '{{.Id}}' ]] || exit 1
        if [[ "$5" == "$new" ]]; then image=3
        elif [[ "$5" == "$(jq -r '.images[1]' "$HOME/legacy")" ]]; then image=2
        elif [[ "$5" == "$(jq -r '.images[2]' "$HOME/legacy")" ]]; then image=1
        else exit 1; fi
        printf 'sha256:%064d\n' "$image" ;;
    pull)
        [[ $# == 2 && "$2" == "$new" && "$(wc -l < "$HOME/verified")" -ge 2 ]] || exit 1
        touch "$HOME/pulled" ;;
    exec)
        if [[ "$3" == /bin/sh ]]; then
            [[ "$2" == "$agent" || "$2" == "$old" ]] || exit 1
            [[ "$4" == -ec && "$5" == *'test -r "$NETKEEP_INSTALL_DIR/compose.yaml"'* ]] || exit 1
            [[ "$5" == *'test -w "$NETKEEP_INSTALL_DIR"'* && "$5" == *'mktemp '* ]] || exit 1
            [[ "$6" == sh && "$7" == "$HOME/installation" && "$PWD" == "$7" ]] || exit 1
            if [[ "$2" == "$old" && "$mode" == missing-shell ]]; then exit 127; fi
            if [[ "$2" == "$old" && "$mode" == readonly ]]; then exit 1; fi
            if [[ "$2" == "$agent" && "$mode" == prepared-readonly ]]; then exit 1; fi
            NETKEEP_INSTALL_DIR="$PWD" /bin/sh -ec "$5" sh "$7"
            [[ -z "$(find . -name '.netkeep-write.*' -print)" ]] || exit 1
            exit 0
        fi
        [[ "$2" == "$agent" && "$3" == /usr/local/bin/netkeep-updater && "$4" == healthcheck && "$mode" != stale ]] || exit 1
        touch "$HOME/healthy" ;;
    compose)
        if [[ "$2" == --env-file ]]; then
            [[ "$4" == --profile && "$5" == '*' && "$6" == -f && "$8" == config ]] || exit 1
            cat "$7"
            exit 0
        fi
        [[ "$2" == --project-name && "$3" == netkeep && "$4" == --env-file && ! -s "$5" && "$6" == -f && "$7" == compose.yaml ]] || exit 1
        shift 7
        case "$1" in
            ps)
                [[ "$2" == -q && "$3" == --no-trunc ]] || exit 1
                if [[ "$4" == app ]]; then echo "$app"
                elif [[ "$4" == worker && "$mode" != missing-worker ]]; then echo "$worker"
                elif [[ "$4" == scheduler && "$mode" != missing-scheduler ]]; then echo "$scheduler"
                elif [[ "$4" == updater && -e "$HOME/changed" && "$mode" != unchanged ]]; then echo "$agent"
                elif [[ "$4" == updater ]]; then echo "$old"
                else exit 1; fi ;;
            up)
                [[ "$*" == 'up -d --no-deps --no-build --pull never --wait --wait-timeout 150 updater' ]] || exit 1
                [[ "$NETKEEP_UPDATER_IMAGE" == "$new" && -f "$HOME/pulled" && ! -e "$HOME/changed" ]] || exit 1
                touch "$HOME/changed" ;;
            exec)
                [[ "$2" == -T && "$*" == *'App\Models\UpdateOperation::query()'* && "$*" == *'1.0.13'* ]] || exit 1
                [[ "$*" == *'isDownForMaintenance()'* && "$*" == *'/.maintenance'* ]] || exit 1
                [[ "$mode" != pending && "$mode" != maintenance ]] || exit 1
                if [[ "$3" == -e ]]; then
                    [[ -e "$HOME/healthy" && "$4" == NETKEEP_RELEASES_URL=https://github.com/lrqnet/NetKeep/releases/download/v1.1.0/prepared-releases.json ]] || exit 1
                    [[ "$5" == app && "$6" == php && "$7" == -r && "$8" == *'app(App\Services\ReleaseDiscoveryService::class)->check(true)'* ]] || exit 1
                    [[ "$8" == *'netkeep.updates.releases_url'* && "$8" == *'manual_eligible'* && "$8" != *'->update('* ]] || exit 1
                    [[ "$8" == *'withoutHeader("If-None-Match")'* && "$8" == *'globalResponseMiddleware'* ]] || exit 1
                    [[ "$8" == *'app(App\Services\UpdaterHeartbeatService::class)->status()["online"]'* && "$mode" != offline-panel ]] || exit 1
                    [[ "${10}" == "$(sha256sum "$HOME/prepared-releases.json" | cut -d' ' -f1)" ]] || exit 1
                    [[ "${11}" == "$(sha256sum "$HOME/prepared-manifest.json" | cut -d' ' -f1)" ]] || exit 1
                    [[ "$mode" != discovery ]] || exit 1
                    echo discovered >> "$HOME/discovery"
                else
                    [[ "$3" == app && "$4" == php && "$5" == -r && $# == 6 ]] || exit 1
                fi ;;
            *) exit 1 ;;
        esac ;;
    *) exit 1 ;;
esac
STUB
chmod +x "$work/bin/"{docker,curl,cosign,sha256sum}
export PATH="$work/bin:$PATH" HOME="$work"
for stub in docker curl cosign sha256sum; do [[ "$(command -v "$stub")" == "$work/bin/$stub" ]]; done
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
new="docker.io/lrqnet/netkeep-updater@sha256:$(printf '%064d' 31)"
echo "$new" > "$work/updater"
echo verified > "$work/update-manifest.sigstore.json"
echo verified > "$work/prepared-manifest.sigstore.json"
jq --arg new "$new" '{services:{app:.images[2], postgres:.images[3], oxidized:.images[0], updater:$new} | map_values({image:.})}' \
    "$fixture" > "$work/compose.yaml"
jq --arg new "$new" --arg sha "sha256:$(sha256sum "$work/compose.yaml" | cut -d' ' -f1)" '
    .version="1.1.0" | .minimum_source_version="1.0.13" | .automatic_eligible=false | .rollback_safe=false |
    .requires_host_steps=true | .compose_sha256=$sha | .images[1]=$new' "$fixture" > "$work/update-manifest.json"
jq '.requires_host_steps=false' "$work/update-manifest.json" > "$work/prepared-manifest.json"
for name in compose.yaml prepared-manifest.json prepared-manifest.sigstore.json; do
    jq -n --arg file "$name" --arg digest "sha256:$(sha256sum "$work/$name" | cut -d' ' -f1)" \
        --argjson size "$(wc -c < "$work/$name")" '{
            name:($file | sub("^prepared";"update")),digest:$digest,size:$size,
            browser_download_url:("https://github.com/lrqnet/NetKeep/releases/download/v1.1.0/" + $file)}'
done | jq -s '[{assets:.,draft:false,prerelease:false,tag_name:"v1.1.0",
    html_url:"https://github.com/lrqnet/NetKeep/releases/tag/v1.1.0"}]' > "$work/prepared-releases.json"

prepare=(bash "$script" --backup-confirmed)
reject() {
    local mode="$1"
    shift
    echo "$mode" > "$work/mode"
    if "$@" > "$work/out" 2> "$work/error"; then
        echo "Unexpected acceptance: $mode" >&2
        exit 1
    fi
    [[ ! -e "$work/discovery" ]] || exit 1
    case "$mode" in
        unchanged|wrong-id|prepared-readonly|stale|offline-panel|discovery) [[ -e "$work/changed" ]]; rm "$work/changed" ;;
        *) [[ ! -e "$work/changed" ]] ;;
    esac
}
reject backup bash "$script"
reject remote env DOCKER_HOST=tcp://example.invalid:2375 "${prepare[@]}"
reject overrides env COMPOSE_FILE=other.yaml "${prepare[@]}"
echo altered > compose.yaml
reject source "${prepare[@]}"
echo official > compose.yaml
for mode in foreign pending maintenance missing-worker missing-scheduler worker-unhealthy scheduler-unhealthy missing-shell readonly; do
    reject "$mode" "${prepare[@]}"
done
[[ ! -e "$work/pulled" ]] || exit 1
for file in update-manifest.sigstore.json prepared-manifest.sigstore.json compose.yaml prepared-releases.json; do
    mv "$work/$file" "$work/saved"
    echo invalid > "$work/$file"
    reject "$file" "${prepare[@]}"
    mv "$work/saved" "$work/$file"
done
for change in '.automatic_eligible=true' '.rollback_safe=true' '.requires_host_steps=true' '.version="1.1.1"'; do
    mv "$work/prepared-manifest.json" "$work/saved"
    jq "$change" "$work/saved" > "$work/prepared-manifest.json"
    reject "$change" "${prepare[@]}"
    mv "$work/saved" "$work/prepared-manifest.json"
done
for mode in unchanged wrong-id prepared-readonly stale offline-panel discovery; do reject "$mode" "${prepare[@]}"; done
echo ok > "$work/mode"
"${prepare[@]}"
"${prepare[@]}"
[[ "$(wc -l < "$work/discovery")" -eq 2 && "$(cat .env)" == untouched && "$(cat compose.yaml)" == official ]] || exit 1
echo 'Offline panel preparation checks passed.'
