#!/usr/bin/env bash
# Test the release contract without a registry, a Docker daemon or signing credentials.
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
script="$root/scripts/release-manifest.sh"
version="$(jq -er .version "$root/.github/release-policy.json")"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/home"
export HOME="$work/home"

reject() {
    local label="$1"
    shift
    if "$@" >"$work/out" 2>"$work/error"; then
        echo "Unexpected acceptance: $label" >&2
        exit 1
    fi
}

if [[ "${1:-}" == --cosign ]]; then
    fixture="$root/tests/Fixtures/release/v1.0.13"
    verify_fixture() {
        cosign verify-blob --trusted-root "$root/docker/updater/trusted_root.json" \
            --bundle "$fixture/update-manifest.sigstore.json" \
            --certificate-identity "https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v$1" \
            --certificate-oidc-issuer https://token.actions.githubusercontent.com "$2"
    }
    verify_fixture 1.0.13 "$fixture/update-manifest.json"
    reject identity verify_fixture 1.0.14 "$fixture/update-manifest.json"
    jq '.images |= reverse' "$fixture/update-manifest.json" > "$work/altered.json"
    reject signature verify_fixture 1.0.13 "$work/altered.json"
elif [[ $# != 0 ]]; then
    exit 2
fi

# Use a normalized Compose fixture. Every service, including recovery, must be checked.
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$1" == compose && "$2" == --project-name && "$4" == --project-directory ]]
[[ "$6" == --profile && "$7" == '*' && "$8" == --file && "${10}" == config && "${11}" == --format && "${12}" == json ]]
[[ "${COMPOSE_DISABLE_ENV_FILE:-}" == 1 && -z "${NETKEEP_IMAGE:-}" ]]
touch "$HOME/rendered"
cat "$9"
MOCK
cat > "$work/bin/cosign" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$1" == verify-blob && "$2" == --trusted-root && -s "$3" && "$4" == --bundle && -f "$5" ]]
[[ "$6" == --certificate-identity && "$7" == "https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v$FIXTURE_VERSION" ]]
[[ "$8" == --certificate-oidc-issuer && "$9" == https://token.actions.githubusercontent.com && -f "${10}" ]]
[[ ! -f "$HOME/signature-failed" ]]
MOCK
chmod +x "$work/bin/docker" "$work/bin/cosign"
export PATH="$work/bin:$PATH" FIXTURE_VERSION="$version" NETKEEP_IMAGE=unexpected
[[ "$(command -v docker)" == "$work/bin/docker" && "$(command -v cosign)" == "$work/bin/cosign" ]]
app="sha256:$(printf '%064d' 1)"
engine="sha256:$(printf '%064d' 2)"
updater="sha256:$(printf '%064d' 3)"
pg="$(sed -nE 's/^ +image: (postgres:[^ ]+)$/\1/p' "$root/compose.yaml")"
jq -n --arg app "docker.io/lrqnet/netkeep@$app" --arg engine "docker.io/lrqnet/netkeep-oxidized@$engine" \
    --arg updater "docker.io/lrqnet/netkeep-updater@$updater" --arg pg "$pg" '
    {services: {
        init:$app, "database-init":$app, app:$app, worker:$app, scheduler:$app, recovery:$app,
        "backup-worker":$app, "notification-worker":$app, postgres:$pg,
        oxidized:$engine, sandbox:$engine, updater:$updater
    } | map_values({image:.})}
' > "$work/base.json"
cp "$work/base.json" "$work/compose.yaml"
generate=(bash "$script" generate "$version" "$work" "$app" "$engine" "$updater")
verify=(bash "$script" verify "$version" "$work")
"${generate[@]}" > "$work/expected.json"
jq -e --arg pg "$pg" '(.images | length == 4 and unique == . and index($pg) != null)' "$work/expected.json" >/dev/null
cp "$work/expected.json" "$work/update-manifest.json"
touch "$work/update-manifest.sigstore.json"
"${verify[@]}"
reject 'wrong build output' bash "$script" generate "$version" "$work" "$engine" "$app" "$updater"

for change in 'del(.services.recovery)' 'del(.services["notification-worker"])' \
    '.services.extra = .services.worker' '.services.sandbox.image = .services.app.image' \
    '.services.worker.image = .services.updater.image' '.services.updater.image = "docker.io/lrqnet/netkeep-updater:latest"' \
    '.services.postgres.image |= sub("18[.][0-9]+";"18.4")' '.services.postgres.image |= sub("[a-f0-9]{64}$";"0"*64)' \
    '.services.app.build = "."'; do
    jq "$change" "$work/base.json" > "$work/compose.yaml"
    reject "$change" "${generate[@]}"
done
cp "$work/base.json" "$work/compose.yaml"
for change in '.images += [.images[0]]' 'del(.images[2])' '.images[2] = .images[0]' \
    '.images[0] |= sub("[a-f0-9]{64}$";"0"*64)' '.version = "0.0.0"' '.schema = 2' \
    '.automatic_eligible |= not' '.unknown = true'; do
    jq "$change" "$work/expected.json" > "$work/update-manifest.json"
    reject "$change" "${verify[@]}"
done
cp "$work/expected.json" "$work/update-manifest.json"
rm "$HOME/rendered"
touch "$HOME/signature-failed"
reject 'signature failure' "${verify[@]}"
rm "$HOME/signature-failed"
printf '\n' >> "$work/compose.yaml"
reject 'altered Compose bytes' "${verify[@]}"
[[ ! -e "$HOME/rendered" ]]
echo 'Release manifest checks passed.'
