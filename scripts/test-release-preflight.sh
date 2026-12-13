#!/bin/sh
set -eu

root="$(CDPATH='' cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir -p scripts docs/release-validation docker/oxidized .github
cp "$root/scripts/release-policy.sh" "$root/scripts/release-preflight.sh" scripts/
cp "$root"/docs/INSTALL.md "$root"/docs/UPGRADE.md "$root"/docs/RELEASE.md docs/
cp "$root"/compose.yaml "$root"/README.md .
cp "$root/docker/oxidized/version.txt" docker/oxidized/
cp "$root/.github/release-policy.json" .github/
version="$(jq -er '.version' .github/release-policy.json)"
tag="v$version"
if [ -f "$root/docs/release-validation/$tag.md" ]; then
    cp "$root/docs/release-validation/$tag.md" docs/release-validation/
fi

preflight() {
    sh scripts/release-preflight.sh "$tag" "$1" "$2" "$3"
}

refuse() {
    reason="$1"
    shift
    if preflight "$@" > result.log 2>&1; then
        echo "Unexpected release approval for $reason" >&2
        exit 1
    fi
}

printf '## [%s] - 2024-02-29\n' "$version" > CHANGELOG.md
preflight candidate candidate tag
report="docs/release-validation/$tag.md"
cp "$report" saved.md
echo 'changed' >> "$report"
refuse 'modified migration report' candidate candidate tag
rm "$report"
refuse 'missing migration report' candidate candidate tag
cp saved.md "$report"
jq '.validated_source_version = "0.0.0"' "$root/.github/release-policy.json" > .github/release-policy.json
refuse 'different stable source' candidate candidate tag
cp "$root/.github/release-policy.json" .github/
refuse 'lightweight tag' candidate candidate commit
refuse 'different main commit' candidate other tag
refuse 'missing remote branch' candidate '' tag
for stamp in 'Em desenvolvimento' '2025-02-29' '2026-1-01' '2026-12-12 extra'; do
    printf '## [%s] - %s\n' "$version" "$stamp" > CHANGELOG.md
    refuse "$stamp" candidate candidate tag
done
printf '## [%s] - Em desenvolvimento\n## [%s] - 2024-02-29\n' "$version" "$version" > CHANGELOG.md
refuse 'duplicate versions' candidate candidate tag
printf '## [unreleased] - future\n## [%s] - 2024-02-29\n' "$version" > CHANGELOG.md
refuse 'out-of-order version' candidate candidate tag
printf '## [%s] - 2024-02-29\n' "$version" > CHANGELOG.md
echo '0.0.0-r99' > docker/oxidized/version.txt
refuse 'mismatched engine' candidate candidate tag
cp "$root/docker/oxidized/version.txt" docker/oxidized/
preflight candidate candidate tag
printf '%s\n' 'Release preflight checks passed.'
