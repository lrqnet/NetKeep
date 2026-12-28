#!/bin/sh
set -eu

# Rebuild the upstream CLI with patched x/net and its minimum dependencies.
version=v5.8.1
module=github.com/docker/compose/v5
expected='h1:b6Y695MqWVstDjC3QWbKq2N8Gd3Au8rt5+qMao00xD8='
target="${1:?Provide an absolute output path}"
case "$target" in /*) ;; *) exit 2 ;; esac
sums="$(cd "$(dirname "$0")" && pwd)/compose.sum"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export CGO_ENABLED=0 GOTOOLCHAIN=local
go mod download -json "$module@$version" > module.json
test "$(awk -F'"' '/"Sum":/ {print $4}' module.json)" = "$expected"
cp -R "$(go env GOMODCACHE)/$module@$version" source
cd source
chmod -R u+w .
go mod edit -require=golang.org/x/net@v0.65.0 -require=golang.org/x/crypto@v0.62.0 \
    -require=golang.org/x/text@v0.45.0 -require=golang.org/x/sys@v0.51.0 -require=golang.org/x/term@v0.49.0
cat "$sums" >> go.sum
go build -mod=readonly -buildvcs=false -trimpath -tags e2e \
    -ldflags="-s -w -X $module/internal.Version=$version+netkeep.2" \
    -o "$target" ./cmd
go version -m "$target" | awk '$2=="golang.org/x/net" && $3=="v0.65.0" {ok=1} END {exit !ok}'
