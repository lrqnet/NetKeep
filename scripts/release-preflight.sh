#!/bin/sh

set -eu

TAG="$1"
RELEASE_SHA="$2"
MAIN_SHA="$3"
TAG_TYPE="$4"

printf '%s\n' "${TAG}" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'
test "${TAG_TYPE}" = 'tag'
test -n "${MAIN_SHA}"
test "${RELEASE_SHA}" = "${MAIN_SHA}"

VERSION="${TAG#v}"
OXIDIZED_VERSION="$(cat docker/oxidized/version.txt)"
test "$(printf '%s\n' "${OXIDIZED_VERSION}" | wc -l)" -eq 1
printf '%s\n' "${OXIDIZED_VERSION}" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-r[1-9][0-9]*$'
sh scripts/release-policy.sh "${VERSION}" >/dev/null
REPORT="docs/release-validation/v${VERSION}.md"
test -s "$REPORT" && test ! -L "$REPORT" || exit 1
test "$(shasum -a 256 "$REPORT" | cut -d " " -f1)" = "$(jq -er .validation_report_sha256 .github/release-policy.json)"
SOURCE="$(jq -er .validated_source_version .github/release-policy.json)"
printf '%s\n' "$SOURCE" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'
grep -Fxq "## v${SOURCE} → v${VERSION}" "$REPORT"
APP_VERSION="$(sed -n 's#.*docker.io/lrqnet/netkeep:\([0-9][0-9.]*\)}#\1#p' compose.yaml | head -n 1)"
UPDATER_VERSION="$(sed -n 's#.*docker.io/lrqnet/netkeep-updater:\([0-9][0-9.]*\)}#\1#p' compose.yaml | head -n 1)"

test "${APP_VERSION}" = "${VERSION}"
test "${UPDATER_VERSION}" = "${VERSION}"
test "$(grep -Fc "docker.io/lrqnet/netkeep-oxidized:${OXIDIZED_VERSION}}" compose.yaml)" -eq 2
python3 - "$VERSION" <<'PYTHON'
from datetime import date
from pathlib import Path
import re
import sys

version = sys.argv[1]
headings = [line for line in Path("CHANGELOG.md").read_text(encoding="utf-8").splitlines()
            if line.startswith("## [")]
prefix = f"## [{version}]"
matches = [line for line in headings if line.startswith(prefix)]
if len(matches) != 1 or matches[0] != headings[0]:
    sys.exit("The release must have a single entry at the top of CHANGELOG.md.")
stamp = matches[0].removeprefix(prefix + " - ")
if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", stamp):
    sys.exit("Replace the development heading with the approved release date.")
try:
    date.fromisoformat(stamp)
except ValueError:
    sys.exit("Invalid release date in CHANGELOG.md.")
PYTHON

grep -Fq 'https://github.com/lrqnet/NetKeep/releases/latest"' README.md
for guide in README.md docs/INSTALL.md; do
    grep -Fq 'https://github.com/lrqnet/NetKeep/releases/latest)' "$guide"
    grep -Fq 'https://github.com/lrqnet/NetKeep/releases/download/$tag' "$guide"
    grep -Fq 'cosign verify-blob' "$guide"
    grep -Fq '.compose_sha256 == $d' "$guide"
done
grep -Fq "releases/download/${TAG}/compose.yaml" docs/UPGRADE.md
grep -Fq "releases/download/${TAG}/compose.yaml" docs/RELEASE.md
