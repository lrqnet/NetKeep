#!/usr/bin/env bash
# Use synthetic release assets without a registry, signing key or Docker daemon.
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
script="$root/scripts/prepared-release.sh"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
stage="$work/release assets"
mkdir "$stage"
original="$stage/update-manifest.json"
prepared="$stage/prepared-manifest.json"
bundle="$stage/prepared-manifest.sigstore.json"

reject() {
    if bash "$script" "$1" "$stage" > "$work/out" 2>"$work/err" || [[ -s "$work/out" ]]; then
        echo "Unexpected output or acceptance for $2" >&2
        exit 1
    fi
}

cat > "$stage/compose.yaml" <<YAML
services:
  app:
    image: docker.io/lrqnet/netkeep@sha256:$(printf '%064d' 1)
  oxidized:
    image: docker.io/lrqnet/netkeep-oxidized@sha256:$(printf '%064d' 2)
  updater:
    image: docker.io/lrqnet/netkeep-updater@sha256:$(printf '%064d' 3)
  postgres:
    image: postgres:18.7-bookworm@sha256:$(printf '%064d' 4)
YAML
hash="$(shasum -a 256 "$stage/compose.yaml" | cut -d' ' -f1)"
awk '/image:/ {print $2}' "$stage/compose.yaml" | jq -Rn --arg digest "sha256:$hash" '
    {schema:1, version:"1.1.0", minimum_source_version:"1.0.13", manual_source_majors:[1],
     automatic_eligible:false, rollback_safe:false, requires_host_steps:true,
     estimated_downtime_seconds:900, compose_sha256:$digest, images:([inputs] | sort)}
' > "$work/base.json"
cp "$work/base.json" "$original"
bash "$script" manifest "$stage" > "$prepared"
jq -es 'length == 2 and (.[0] | .requires_host_steps = false) == .[1]' "$original" "$prepared" >/dev/null
cmp "$original" "$work/base.json"
cp "$prepared" "$work/expected.json"
reject feed 'missing bundle'
printf '{"fixture":"synthetic"}\n' > "$bundle"
bash "$script" feed "$stage" > "$work/feed.json"
jq -e '
    type == "array" and length == 1 and
    (.[0] | .tag_name == "v1.1.0" and .draft == false and .prerelease == false and
     .html_url == "https://github.com/lrqnet/NetKeep/releases/tag/v1.1.0" and
     (.assets | length == 3))
' "$work/feed.json" >/dev/null
for file in compose.yaml prepared-manifest.json prepared-manifest.sigstore.json; do
    name="${file/prepared-/update-}"
    hash="$(shasum -a 256 "$stage/$file" | cut -d' ' -f1)"
    size="$(wc -c < "$stage/$file" | tr -d ' ')"
    jq -e --arg name "$name" --arg file "$file" --arg digest "sha256:$hash" --argjson size "$size" '
        [.[0].assets[] | select(.name == $name and .size == $size and .digest == $digest and
            .browser_download_url == ("https://github.com/lrqnet/NetKeep/releases/download/v1.1.0/" + $file))]
        | length == 1
    ' "$work/feed.json" >/dev/null
done

for mutation in '.version="1.1.1"' '.minimum_source_version="1.0.12"' '.manual_source_majors=[1,2]' \
    '.automatic_eligible=true' '.rollback_safe=true' '.requires_host_steps=false' '.schema=true' \
    '.rollback_safe=0' '.estimated_downtime_seconds=0' 'del(.automatic_eligible)' '.unknown=1' \
    '.images += [.images[0]]' '.images[0]=.images[1]' '.images[2]="docker.io/lrqnet/netkeep:latest"' \
    '.images[0] |= sub("lrqnet"; "untrusted")' '.images[3] |= sub("18[.]7";"18.4")' \
    '.images[1] |= sub("[0-9]{64}$";"a"*64)' '.compose_sha256="sha256:"+("0"*64)'; do
    jq "$mutation" "$work/base.json" > "$original"
    reject manifest "$mutation"
done
cat "$work/base.json" "$work/base.json" > "$original"
reject manifest 'multiple JSON documents'
sed '1s/{/{"schema":2,/' "$work/base.json" > "$original"
reject manifest 'duplicate key'
cp "$work/base.json" "$original"
jq '.automatic_eligible=true' "$work/expected.json" > "$prepared"
reject feed 'changed prepared policy'
cp "$work/expected.json" "$prepared"
printf '\n' >> "$stage/compose.yaml"
reject feed 'changed Compose bytes'
reject manifest 'changed Compose bytes'
echo 'Prepared release checks passed.'
