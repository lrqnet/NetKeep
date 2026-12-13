#!/usr/bin/env bash
# The workflow verifies the standard release and signs the prepared manifest separately.
set -Eeuo pipefail
if [[ $# != 2 || ( "$1" != manifest && "$1" != feed ) ]]; then
    echo 'Usage: prepared-release.sh manifest|feed DIST' >&2
    exit 2
fi

python3 -I - "$1" "$2" <<'PYTHON'
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

mode, directory = sys.argv[1:]
stage = Path(directory)
release = "https://github.com/lrqnet/NetKeep/releases"
tag = "v1.1.0"


def read(name, limit=1048576):
    path = stage / name
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
        sys.exit(f"Missing, linked, empty or oversized release asset: {name}")
    return path.read_bytes()


def digest(data):
    return "sha256:" + sha256(data).hexdigest()


def unique_object(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        sys.exit("Duplicate JSON key in release asset.")
    return fields


def parse(data):
    try:
        value = json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)
    except ValueError:
        sys.exit("Invalid release asset JSON.")
    if not isinstance(value, dict) or not value:
        sys.exit("Expected a nonempty release object.")
    return value


compose = read("compose.yaml")
manifest = parse(read("update-manifest.json"))
images = manifest.get("images")
repositories = {
    "docker.io/lrqnet/netkeep",
    "docker.io/lrqnet/netkeep-oxidized",
    "docker.io/lrqnet/netkeep-updater",
    "postgres:18.7-bookworm",
}
if not isinstance(images, list) or len(images) != len(repositories):
    sys.exit("Unexpected release image count.")
for image in images:
    if not isinstance(image, str) or not re.fullmatch(r"[^@]+@sha256:[0-9a-f]{64}", image):
        sys.exit("Invalid image digest.")
    repository = image.split("@")[0]
    if repository not in repositories or image.encode() not in compose:
        sys.exit("Unexpected, duplicate or mismatched release image.")
    repositories.remove(repository)

# Match JSON types strictly, including the distinction between booleans and integers.
expected = {
    "schema": 1,
    "version": "1.1.0",
    "minimum_source_version": "1.0.13",
    "manual_source_majors": [1],
    "automatic_eligible": False,
    "rollback_safe": False,
    "requires_host_steps": True,
    "estimated_downtime_seconds": 900,
    "compose_sha256": digest(compose),
    "images": images,
}
if json.dumps(manifest, sort_keys=True) != json.dumps(expected, sort_keys=True):
    sys.exit("Expected the official manual 1.0.13 to 1.1.0 release policy and Compose digest.")

manifest["requires_host_steps"] = False
prepared = (json.dumps(manifest, indent=2) + "\n").encode()
if mode == "manifest":
    sys.stdout.buffer.write(prepared)
    sys.exit(0)

if read("prepared-manifest.json") != prepared:
    sys.exit("The prepared manifest differs from the expected transformation.")
bundle = read("prepared-manifest.sigstore.json", 4194304)
parse(bundle)


def asset(name, filename, data):
    return {
        "name": name,
        "browser_download_url": f"{release}/download/{tag}/{filename}",
        "size": len(data),
        "digest": digest(data),
    }


# The old panel indexes by the original names and downloads each asset by URL.
print(json.dumps([{
    "tag_name": tag,
    "html_url": f"{release}/tag/{tag}",
    "draft": False,
    "prerelease": False,
    "assets": [
        asset("compose.yaml", "compose.yaml", compose),
        asset("update-manifest.json", "prepared-manifest.json", prepared),
        asset("update-manifest.sigstore.json", "prepared-manifest.sigstore.json", bundle),
    ],
}], indent=2))
PYTHON
