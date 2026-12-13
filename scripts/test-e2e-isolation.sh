#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/netkeep-e2e-guard.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH" NETKEEP_E2E_PROJECT=netkeep-synthetic
export NETKEEP_DOCKER_CALLS="$work/calls"

cat > "$work/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> "$NETKEEP_DOCKER_CALLS"
case "$1" in
    ps|volume|network)
        if [[ "$1" == "$EXISTING_RESOURCE" ]]; then echo existing; fi
        ;;
    *) exit 88 ;;
esac
STUB
chmod 700 "$work/docker"

for resource in ps volume network; do
    : > "$NETKEEP_DOCKER_CALLS"
    if EXISTING_RESOURCE="$resource" bash "$root/scripts/e2e-test.sh" chromium >"$work/output" 2>&1; then
        echo "Unexpected success with existing $resource" >&2
        exit 1
    fi
    grep -q 'already in use' "$work/output"
    grep -Fqx 'ps -aq --filter label=com.docker.compose.project=netkeep-synthetic' "$NETKEEP_DOCKER_CALLS"
    grep -Fqx 'volume ls -q --filter name=^netkeep-synthetic_' "$NETKEEP_DOCKER_CALLS"
    grep -Fqx 'network ls -q --filter name=^netkeep-synthetic_' "$NETKEEP_DOCKER_CALLS"
    [[ "$(wc -l < "$NETKEEP_DOCKER_CALLS")" -eq 3 ]]
done
echo 'E2E isolation checks passed.'
