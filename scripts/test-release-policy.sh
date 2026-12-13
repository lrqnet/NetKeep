#!/bin/sh

set -eu

SCRIPT="$PWD/scripts/release-policy.sh"
POLICY=".github/release-policy.json"
sh "$SCRIPT" "$(jq -r .version "$POLICY")" >/dev/null
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEST_ROOT"' EXIT
mkdir -p "$TEST_ROOT/.github" "$TEST_ROOT/docs/release-validation"
cd "$TEST_ROOT"

expect_refused() {
    if sh "$SCRIPT" "$1" >/dev/null 2>&1; then
        echo "Accepted unsafe release policy: $2" >&2
        exit 1
    fi
}

cat > manual.json <<'JSON'
{
    "version": "1.1.1",
    "minimum_source_version": "1.1.0",
    "manual_source_majors": [1],
    "automatic_eligible": false,
    "rollback_safe": false,
    "requires_host_steps": true,
    "estimated_downtime_seconds": 600
}
JSON

cp manual.json "$POLICY"
sh "$SCRIPT" 1.1.1 | jq -e '.requires_host_steps and (.rollback_safe == false) and (.automatic_eligible == false)' >/dev/null
expect_refused 1.1.2 "stale policy"
for change in 'del(.requires_host_steps)' '.minimum_source_version = "1.1.2"' '.manual_source_majors = []' '.rollback_safe = true' '.automatic_eligible = "false"' '.automatic_eligible = true' '.requires_host_steps = false'; do
    jq "$change" manual.json > "$POLICY"
    expect_refused 1.1.1 "$change"
done

REPORT="docs/release-validation/v1.1.1.md"
echo 'Fixture for local release policy checks' > "$REPORT"
HASH="$(shasum -a 256 "$REPORT" | cut -d " " -f1)"
jq --arg hash "$HASH" '.requires_host_steps = false | .validation_report_sha256 = $hash | .automatic_eligible = true' manual.json > "$POLICY"
expect_refused 1.1.1 "automatic update without rollback"
jq '.rollback_safe = true' "$POLICY" > automatic.json
cp automatic.json "$POLICY"
sh "$SCRIPT" 1.1.1 | jq -e '.automatic_eligible and .rollback_safe and (has("validation_report_sha256") | not)' >/dev/null
jq '.manual_source_majors += [2]' automatic.json > "$POLICY"
expect_refused 1.1.1 "automatic major upgrade"
cp automatic.json "$POLICY"
echo 'Modified evidence' >> "$REPORT"
expect_refused 1.1.1 "evidence digest changed"
rm "$REPORT"
expect_refused 1.1.1 "missing report"
