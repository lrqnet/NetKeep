#!/usr/bin/env bash
# Exercise an upgrade and an old-version data probe in a new Compose project.
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_version="$(jq -er .minimum_source_version "$root/.github/release-policy.json")"
target_version="$(jq -er .version "$root/.github/release-policy.json")"
work="$(mktemp -d /tmp/netkeep-rehearsal.XXXXXXXXXX)"
project="netkeep-rehearsal-$(basename "$work" | cut -d. -f2 | tr '[:upper:]' '[:lower:]')"
started=false
unset candidate_app candidate_engine endpoint
cleanup() {
    if [[ "$started" == true ]]; then
        # A service or volume from the source may no longer exist in the target.
        local failed=false
        for file in "$work/target.json" "$work/source.json"; do
            compose "$file" down --remove-orphans --volumes --timeout 30 || failed=true
        done
        if [[ "$failed" == true ]]; then
            echo "Cleanup failed. Preserve $work and inspect project $project." >&2
            exit 1
        fi
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
: > "$work/empty"

local_docker() {
    if [[ -n "${endpoint:-}" ]]; then
        set -- --host "$endpoint" "$@"
    fi
    env -i PATH="$PATH" HOME="$HOME" PWD="$work" NETKEEP_BIND_IP=127.0.0.1 \
        NETKEEP_HTTP_PORT=0 NETKEEP_HTTPS_PORT=0 \
        NETKEEP_IMAGE="${candidate_app:-}" NETKEEP_OXIDIZED_IMAGE="${candidate_engine:-}" docker "$@"
}

compose() {
    local file="$1"
    shift
    local_docker compose --project-name "$project" --project-directory "$work" \
        --env-file "$work/empty" --file "$file" "$@"
}

render() {
    local file="$1" output="$2"
    # No host paths, published ports, shared volumes, or external network access.
    compose "$file" config --format json | jq -e --arg project "$project" '
        del(.services.updater, .services[].ports) |
        .networks |= map_values(.internal = true) |
        select(.name == $project and
            all(.services[]; (.container_name == null) and
                (.privileged != true) and (.network_mode == null or .network_mode == "none") and
                (.build == null) and (.volumes_from == null) and (.devices == null) and
                (.configs == null) and (.secrets == null) and
                all(.volumes[]?; .type == "volume")) and
            all(.volumes[], .networks[]; (.external != true) and
                ((.driver_opts // {}) | length == 0) and
                (.name | startswith($project + "_"))))
    ' > "$output"
    compose "$output" config --quiet
}

render_local() {
    local app="$1" engine="$2"
    candidate_app="$app" candidate_engine="$engine" \
        render "$root/compose.yaml" "$work/target.json"
    jq -e --arg app "$app" --arg engine "$engine" 'all(.services | to_entries[];
        if .key == "postgres" then (.value.image | test("^postgres:18[.][^@]+@sha256:[a-f0-9]{64}$"))
        elif .key == "oxidized" or .key == "sandbox" then .value.image == $engine
        else .value.image == $app end)' "$work/target.json" >/dev/null
}

verify_local_image() {
    local image="$1" expected="$2" actual
    [[ "$expected" =~ ^sha256:[a-f0-9]{64}$ ]]
    actual="$(local_docker image inspect --format '{{.Id}}' "$image")"
    if [[ "$actual" != "$expected" ]]; then
        echo "Unexpected local image ID for $image. Rebuild the candidate." >&2
        exit 1
    fi
}

signed_compose() {
    local artifacts="$1" version="$2" stage="$3"
    mkdir "$stage"
    cp "$artifacts/compose.yaml" "$artifacts/update-manifest.json" \
        "$artifacts/update-manifest.sigstore.json" "$stage/"
    bash "$root/scripts/release-manifest.sh" verify "$version" "$stage" "$endpoint"
}

if [[ "${1:-}" == --check ]]; then
    render_local "sha256:$(printf '%064d' 1)" "sha256:$(printf '%064d' 2)"
    exit 0
fi
if [[ "$#" -ne 2 || "${NETKEEP_DISPOSABLE_REHEARSAL:-}" != yes ]]; then
    echo 'Use --check or NETKEEP_DISPOSABLE_REHEARSAL=yes bash scripts/rehearse-update.sh SOURCE_DIR TARGET_DIR|--local' >&2
    exit 2
fi

endpoint="$(local_docker context inspect --format '{{.Endpoints.docker.Host}}')"
[[ "$endpoint" == unix:///* ]]
signed_compose "$1" "$source_version" "$work/source"
render "$work/source/compose.yaml" "$work/source.json"
if [[ "$2" == --local ]]; then
    echo "Unsigned candidate from local images. This cannot attest a signed release."
    verify_local_image netkeep-rehearsal-app:local "${NETKEEP_REHEARSAL_APP_ID:?Provide the candidate app build ID}"
    verify_local_image netkeep-rehearsal-oxidized:local "${NETKEEP_REHEARSAL_OXIDIZED_ID:?Provide the candidate engine build ID}"
    # Compose must start the verified image IDs, even if a tag moves during the rehearsal.
    render_local "$NETKEEP_REHEARSAL_APP_ID" "$NETKEEP_REHEARSAL_OXIDIZED_ID"
else
    signed_compose "$2" "$target_version" "$work/target"
    render "$work/target/compose.yaml" "$work/target.json"
fi

for file in "$work/source.json" "$work/target.json"; do
    compose "$file" config --images | sort -u | while read -r image; do
        local_docker image inspect --format '{{.Id}}' "$image"
    done
done
containers="$(local_docker ps -aq --filter "label=com.docker.compose.project=$project")"
volumes="$(local_docker volume ls -q --filter "name=^${project}_")"
networks="$(local_docker network ls -q --filter "name=^${project}_")"
[[ -z "$containers" && -z "$volumes" && -z "$networks" ]]

# Bootstrap each image with its own cache files, even against a shared database.
probe() {
    local file="$1" version="$2" expected="$3" replacement="$4"
    compose "$file" run --rm --no-deps --pull never -T \
        -e APP_CONFIG_CACHE=/tmp/config.php -e APP_ROUTES_CACHE=/tmp/routes.php \
        -e APP_SERVICES_CACHE=/tmp/services.php -e APP_PACKAGES_CACHE=/tmp/packages.php \
        -e GIT_CONFIG_NOSYSTEM=1 -e GIT_CONFIG_GLOBAL=/dev/null -e GIT_ALLOW_PROTOCOL= \
        -e APP_EVENTS_CACHE=/tmp/events.php app php -r '
        require "vendor/autoload.php";
        $app = require "bootstrap/app.php";
        $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
        if (ltrim((string) config("netkeep.version"), "v") !== $argv[1]) {
            throw new RuntimeException("unexpected_app_version");
        }
        $row = App\Models\Organization::query()->firstOrNew();
        if ($argv[2] !== "seed" && ($row->name !== $argv[2] || ($row->settings["probe"] ?? null) !== "synthetic")) {
            throw new RuntimeException("fixture_read_failed");
        }
        $row->name = $argv[3];
        $row->slug ??= "rehearsal";
        $row->settings = array_merge($row->settings ?? [], ["probe" => "synthetic"]);
        $row->saveOrFail();
        if ($row->refresh()->name !== $argv[3]) {
            throw new RuntimeException("fixture_write_failed");
        }

        $destination = App\Models\BackupDestination::query()->firstOrNew(["name" => "rehearsal"]);
        if ($argv[2] === "seed") {
            $destination->type = "local";
            $destination->enabled = false;
        } else {
            if (!$destination->exists || $destination->enabled ||
                ($destination->config["phase"] ?? null) !== $argv[2]) {
                throw new RuntimeException("encrypted_fixture_read_failed");
            }
            // The new column must survive an old-image write without being reset to its default.
            $expectedCopies = $argv[2] === "before" ? 0 : 2;
            if ((int) ($destination->getAttributes()["minimum_copies"] ?? -1) !== $expectedCopies) {
                throw new RuntimeException("retention_migration_check_failed");
            }
            if ($argv[2] === "before") {
                $destination->minimum_copies = 2;
            }
        }
        $destination->config = ["phase" => $argv[3]];
        $destination->saveOrFail();
        if (($destination->refresh()->config["phase"] ?? null) !== $argv[3]) {
            throw new RuntimeException("encrypted_fixture_write_failed");
        }

        // Only the isolated source image seeds the two historical configurations.
        $uuid = "6f4667e7-617b-478c-99ba-26449d710b6c";
        $path = "default/".$uuid;
        $repository = (string) config("netkeep.oxidized.git_path");
        if (!is_dir($repository."/.git") || is_link($repository) || is_link($repository."/.git")) {
            throw new RuntimeException("fixture_repository_unavailable");
        }
        $git = static fn (array $args): string => trim(app(App\Services\GitProcessFactory::class)
            ->make($repository, ["-c", "core.hooksPath=/dev/null", ...$args])->mustRun()->getOutput());
        $configs = ["hostname rehearsal-a\n", "hostname rehearsal-b\n"];
        if ($argv[2] === "seed") {
            $site = App\Models\Site::query()->create(["name" => "Rehearsal site", "description" => "seed"]);
            $device = App\Models\Device::query()->create([
                "uuid" => $uuid, "site_id" => $site->id, "name" => "router-seed",
                "ip_address" => "192.0.2.19", "oxidized_model" => "ios",
                "enabled" => false, "status" => App\Enums\DeviceStatus::Disabled,
            ]);
            Illuminate\Support\Facades\File::ensureDirectoryExists($repository."/default", 0770);
            foreach ($configs as $index => $config) {
                if (file_put_contents($repository."/".$path, $config) !== strlen($config)) {
                    throw new RuntimeException("fixture_configuration_write_failed");
                }
                $git(["add", "--", $path]);
                $git(["commit", "-m", "Synthetic configuration ".($index + 1), "--", $path]);
                $device->backupRuns()->create([
                    "status" => "success", "changed" => true, "started_at" => now(), "finished_at" => now(),
                    "git_commit" => $git(["rev-parse", "HEAD"]),
                ]);
            }
        }

        $device = App\Models\Device::query()->where("uuid", $uuid)->sole();
        $site = $device->site;
        if ($site?->name !== "Rehearsal site" || $site->description !== $argv[2] ||
            $device->name !== "router-".$argv[2] || $device->ip_address !== "192.0.2.19" ||
            $device->enabled || $device->status !== App\Enums\DeviceStatus::Disabled) {
            throw new RuntimeException("fixture_device_site_mismatch");
        }
        $git(["fsck", "--full", "--strict"]);
        $history = app(App\Services\GitHistory::class);
        $versions = array_reverse($history->versions($device));
        $commits = $device->backupRuns()->where("status", "success")->orderBy("id")->pluck("git_commit")->all();
        if (count($commits) !== 2 || count(array_unique($commits)) !== 2 ||
            array_column($versions, "hash") !== $commits || $history->content($device) !== $configs[1]) {
            throw new RuntimeException("fixture_history_mismatch");
        }
        foreach ($commits as $index => $commit) {
            if ($history->content($device, $commit) !== $configs[$index]) {
                throw new RuntimeException("fixture_configuration_mismatch");
            }
        }
        // Both versions must preserve the same UUID history when metadata is edited.
        $site->description = $argv[3];
        $site->saveOrFail();
        $device->name = "router-".$argv[3];
        $device->saveOrFail();
        if ($site->refresh()->description !== $argv[3] || $device->refresh()->name !== "router-".$argv[3]) {
            throw new RuntimeException("fixture_device_write_failed");
        }
    ' "$version" "$expected" "$replacement"
}

echo "Starting disposable project $project"
started=true
compose "$work/source.json" up -d --no-build --pull never --wait --wait-timeout 360 app
probe "$work/source.json" "$source_version" seed before
compose "$work/source.json" stop app
compose "$work/target.json" up -d --no-build --pull never --wait --wait-timeout 360 app
probe "$work/target.json" "$target_version" before migrated

# Inject loss of the new app after migrations, leaving the data in place.
compose "$work/target.json" stop app
running="$(compose "$work/target.json" ps --quiet --status running app)"
[[ -z "$running" ]]
probe "$work/source.json" "$source_version" migrated recovered
compose "$work/target.json" up -d --no-build --pull never --wait --wait-timeout 360
probe "$work/target.json" "$target_version" recovered verified
echo "Migration, organization, encryption, retention, site, device and Git history probes passed for $source_version -> $target_version."
