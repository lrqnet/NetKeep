#!/usr/bin/env bash
set -euo pipefail

image="${1:?Provide a local updater image}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d /tmp/netkeep-offline.XXXXXXXX)"
trap 'rm -rf -- "$work"' EXIT
cp "$root/tests/Fixtures/release/v1.0.13/"update-manifest*.json "$work/"
cp "$work/update-manifest.json" "$work/changed.json"
printf ' ' >> "$work/changed.json"
chmod 755 "$work"
chmod 644 "$work"/*.json

verify() {
    docker run --rm --pull never --network none --read-only --cap-drop ALL \
        --security-opt no-new-privileges --pids-limit 64 --memory 128m --tmpfs /tmp:rw,noexec,nosuid,nodev,size=32m \
        --mount "type=bind,src=$work,dst=/fixture,readonly" \
        --entrypoint cosign "$image" verify-blob \
        --trusted-root /usr/local/share/netkeep/trusted_root.json \
        --bundle /fixture/update-manifest.sigstore.json \
        --certificate-identity "https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v$1" \
        --certificate-oidc-issuer https://token.actions.githubusercontent.com "/fixture/$2"
}

verify 1.0.13 update-manifest.json
if verify 1.0.14 update-manifest.json >"$work/identity.log" 2>&1; then
    echo 'Unexpected signer identity was accepted.' >&2
    exit 1
fi
grep -q 'failed to verify certificate identity' "$work/identity.log"
if verify 1.0.13 changed.json >"$work/changed.log" 2>&1; then
    echo 'Changed manifest was accepted.' >&2
    exit 1
fi
grep -q 'invalid signature' "$work/changed.log"
echo 'Offline signature checks passed.'
