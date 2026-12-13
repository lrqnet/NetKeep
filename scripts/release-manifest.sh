#!/usr/bin/env bash
# Generate from the rendered Compose services or verify a signed release before rendering it.
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mode="${1:?Use generate or verify}"
version="${2:?Provide the release version without v}"
stage="$(cd "${3:?Provide the release artifact directory}" && pwd)"
manifest="$stage/update-manifest.json"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]

case "$mode" in
    generate)
        [[ "$#" == 6 ]]
        for digest in "$4" "$5" "$6"; do
            [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
        done ;;
    verify)
        [[ "$#" == 3 || ( "$#" == 4 && "$4" == unix:///* ) ]]
        cosign verify-blob --trusted-root "$root/docker/updater/trusted_root.json" \
            --bundle "$stage/update-manifest.sigstore.json" \
            --certificate-identity "https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v$version" \
            --certificate-oidc-issuer https://token.actions.githubusercontent.com "$manifest" ;;
    *) exit 2 ;;
esac

compose_sha="sha256:$(shasum -a 256 "$stage/compose.yaml" | cut -d' ' -f1)"
if [[ "$mode" == verify ]]; then
    # Check the exact bytes and version before interpreting the signed Compose file.
    jq -es --arg version "$version" --arg digest "$compose_sha" '
        length == 1 and (.[0] | .schema == 1 and .version == $version and .compose_sha256 == $digest)
    ' "$manifest" >/dev/null
fi

render_services() {
    local client=(docker)
    if [[ -n "$1" ]]; then
        client+=(--host "$1")
    fi
    # Include recovery and ignore installation-specific overrides, credentials and env files.
    env -i HOME="$HOME" PATH="$PATH" PWD="$stage" COMPOSE_DISABLE_ENV_FILE=1 \
        "${client[@]}" compose --project-name netkeep-manifest --project-directory "$stage" \
        --profile '*' --file "$stage/compose.yaml" config --format json
}

endpoint=''
if [[ "$mode" == verify ]]; then
    endpoint="${4:-}"
fi
images="$(render_services "$endpoint" | jq -ces --arg version "$version" '
    if length != 1 then error("Expected a single Compose document") else .[0].services end as $services |
    $services.app.image as $app |
    $services.oxidized.image as $engine |
    $services.updater.image as $updater |
    $services.postgres.image as $pg |
    ($version == "1.0.13") as $legacy |
    (if $legacy then "18[.]4" else "18[.](?:[7-9]|[1-9][0-9]+)" end) as $pg_version |
    def pinned($repository): type == "string" and test("^" + $repository + "@sha256:[a-f0-9]{64}\\z");
    if ($app | pinned("docker[.]io/lrqnet/netkeep")) and
       ($engine | pinned("docker[.]io/lrqnet/netkeep-oxidized")) and
       ($updater | pinned("docker[.]io/lrqnet/netkeep-updater")) and
       ($pg | pinned("postgres:" + $pg_version + "-bookworm"))
    then . else error("Unexpected release image or digest") end |
    ({
        init:$app, "database-init":$app, app:$app, worker:$app, scheduler:$app, recovery:$app,
        oxidized:$engine, sandbox:$engine, updater:$updater, postgres:$pg
    } + (if $legacy then {} else {"backup-worker":$app, "notification-worker":$app} end)) as $expected |
    if ($services | keys) != ($expected | keys) or
       any($expected | to_entries[]; $services[.key].image != .value or $services[.key].build != null)
    then error("Unexpected Compose service or image assignment") else [$app,$engine,$updater,$pg] end
')"

if [[ "$mode" == generate ]]; then
    policy="$(cd "$root" && sh scripts/release-policy.sh "$version")"
    pg="$(sed -nE 's/^ +image: (postgres:[^ ]+)$/\1/p' "$root/compose.yaml")"
    jq -ne --argjson policy "$policy" --argjson images "$images" --arg digest "$compose_sha" \
        --arg app "$4" --arg engine "$5" --arg updater "$6" --arg pg "$pg" '
        if ($images[0:3] | map(split("@")[1])) != [$app,$engine,$updater] or $images[3] != $pg
        then error("Compose differs from the build outputs")
        else $policy + {schema:1,compose_sha256:$digest,images:($images | sort)} end
    '
else
    jq -e --argjson images "$images" '(.images | sort) == ($images | sort)' "$manifest" >/dev/null
    if [[ "$version" == "$(jq -er .version "$root/.github/release-policy.json")" ]]; then
        policy="$(cd "$root" && sh scripts/release-policy.sh "$version")"
        jq -e --argjson policy "$policy" 'del(.images, .compose_sha256, .schema) == $policy' "$manifest" >/dev/null
    fi
fi
