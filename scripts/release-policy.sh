#!/bin/sh

set -eu

VERSION="$1"
POLICY=".github/release-policy.json"

# The validation record is repository evidence, not an extra manifest field.
jq -es --arg version "$VERSION" '
    def semver: type == "string" and test("^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$");
    def parts: split(".") | map(tonumber);
    def integer: type == "number" and . == floor;

    length == 1 and (.[0] |
        (.minimum_source_version | parts[0]) as $minimum |
        .version == $version and (.version | semver) and
        (.minimum_source_version | semver) and
        (.minimum_source_version | parts) < (.version | parts) and
        (.manual_source_majors | type == "array" and length > 0 and
            all(.[]; integer and . >= $minimum) and index($minimum) != null) and
        (.automatic_eligible | type == "boolean") and
        (.rollback_safe | type == "boolean") and
        (.requires_host_steps | type == "boolean") and
        (.estimated_downtime_seconds | integer and . >= 30 and . <= 3600) and
        (if .requires_host_steps then
            (.automatic_eligible == false and .rollback_safe == false)
        else
            (.validation_report_sha256 | type == "string" and test("^[a-f0-9]{64}$"))
        end) and
        (if .automatic_eligible then
            .rollback_safe and .manual_source_majors == [(.version | parts[0])]
        else true end)
    )
' "$POLICY" >/dev/null

if jq -e '.requires_host_steps == false' "$POLICY" >/dev/null; then
    REPORT="docs/release-validation/v${VERSION}.md"
    test -s "$REPORT"
    test ! -L "$REPORT"
    test "$(shasum -a 256 "$REPORT" | cut -d " " -f1)" = "$(jq -r '.validation_report_sha256' "$POLICY")"
fi

jq '{version, minimum_source_version, manual_source_majors, automatic_eligible, rollback_safe, requires_host_steps, estimated_downtime_seconds}' "$POLICY"
