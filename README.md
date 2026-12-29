<p align="center">
  <img src="docs/assets/netkeep-logo.svg" alt="NetKeep — open network configuration backup" width="720">
</p>

<p align="center">
  A free, modern control panel for collecting, versioning, comparing, and protecting network device configurations.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-34d399" alt="AGPL-3.0 license"></a>
  <a href="https://github.com/lrqnet/NetKeep/releases/latest"><img src="https://img.shields.io/github/v/release/lrqnet/NetKeep?color=0f172a" alt="Latest published NetKeep release"></a>
  <a href="https://hub.docker.com/r/lrqnet/netkeep"><img src="https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ed?logo=docker&logoColor=white" alt="Docker images for amd64 and arm64"></a>
  <a href="https://github.com/ytti/oxidized"><img src="https://img.shields.io/badge/Oxidized-1.0.0-475569" alt="Oxidized 1.0.0"></a>
</p>

<p align="center">
  <a href="https://netkeep.dev">Website</a> ·
  <a href="https://demo.netkeep.dev">Live demo</a> ·
  <a href="https://netkeep.dev/install/">Installation</a> ·
  <a href="https://github.com/lrqnet/NetKeep/releases">Releases</a>
</p>

This branch targets **v1.3.0**. Check the [published releases](https://github.com/lrqnet/NetKeep/releases)
for the version and security fixes available to install. The [changelog](CHANGELOG.md)
lists changes by version. From **v1.2.0**, the owner can update to v1.3.0 in the panel.
Older installations update one version at a time, as described in the [upgrade guide](docs/UPGRADE.md).
Upgrading from **v1.0.13** first requires the one-time host preparation.
Keep a verified, encrypted backup outside the installation.

NetKeep is designed for Internet service providers and infrastructure teams
that need a safe and approachable way to manage network configuration backups.
It uses [Oxidized 1.0.0](https://github.com/ytti/oxidized) as its collection engine,
with [upstream model regression tests](docker/oxidized/README.md), and adds
inventory, authentication, audit logs, permanent Git history, notifications,
and encrypted redundancy.

<p align="center">
  <img src="docs/assets/netkeep-dashboard-preview.webp" alt="NetKeep dashboard in dark mode with fictional example network data" width="1200">
</p>

> [!IMPORTANT]
> In safe mode, NetKeep collects, compares, and exports configurations without
> applying changes to equipment. This guarantee is conditional on reviewed
> drivers and guided models. Enabling arbitrary Ruby or an unreviewed driver
> explicitly weakens that guarantee.

> [!WARNING]
> Full router, switch, and firewall configurations may contain passwords,
> tokens, SNMP communities, and sensitive network details. Treat the NetKeep
> host and every backup as highly sensitive infrastructure. Use encrypted
> storage, restrict administrative access, and never post real configurations
> or credentials in public issues.

## Highlights

- Deployment with a signed release manifest and Docker Compose and no required `.env` file.
- Laravel 13, PHP 8.4.28, PostgreSQL, FrankenPHP, React 19, TypeScript, and
  Tailwind CSS 4.
- Oxidized isolated inside the Compose network with no host port exposed.
- NetKeep-controlled persistent collection queue with deduplication, cooldowns,
  bounded retries, global limits, and per-site concurrency.
- Per-device collection history with a role-safe event timeline, live SSE
  updates, stable failure categories, retries, and request attribution.
- Owner- or administrator-initiated diagnostics in the isolated sandbox, with
  raw traces encrypted before persistent storage and automatically purged after
  24 hours.
- Administrative approval of destination, credential, driver, and SSH host key
  before any new device can be collected.
- Devices, sites, groups, tags, vendors, physical models, drivers, and CSV
  import or export.
- Reusable encrypted credential profiles with per-device overrides.
- Permanent Git history, immediate collection, downloads, search, and unified
  or side-by-side diffs.
- Guided models constrained to reviewed read-only commands, plus an isolated
  test engine. Arbitrary Ruby is owner-only and disabled by default.
- Read-only inventory synchronization with LibreNMS and NetBox.
- Email, signed webhook, and Telegram notifications.
- Encrypted full backups to local storage, S3-compatible services or Google Drive, and private
  Git mirroring.
- Owner, administrator, operator, and reader roles, with optional TOTP 2FA and
  passkeys.
- English, Brazilian Portuguese, Latin American Spanish, and French interfaces.
- Hourly official-release detection and signed, coordinated stack updates with
  mandatory encrypted recovery snapshots, idempotent submission, and durable
  progress across navigation or app restarts.
- Multi-architecture images for `linux/amd64` and `linux/arm64`.

## How it works

```mermaid
flowchart LR
    devices["Network devices"] -->|"Read-only collection"| oxidized["Oxidized 1.0.0"]
    panel["NetKeep panel"] -->|"Nodes and collection control"| oxidized
    oxidized -->|"Versioned configurations"| git[("Permanent Git history")]
    git --> panel
    postgres[("PostgreSQL")] <--> panel
    panel --> review["Search, versions, diffs, and downloads"]
    panel --> notify["Email, webhook, and Telegram"]
    git --> backup["Encrypted local, S3, or Google Drive backups"]
    git --> mirror["Private Git mirror"]
```

The NetKeep panel manages inventory, encrypted credentials, schedules, users,
and policies. Oxidized receives nodes through an internal authenticated
endpoint, connects to the equipment, and stores every collected version in
Git. The panel then exposes history and differences without publishing the
Oxidized API or PostgreSQL to the host.

Oxidized's native interval and retries are disabled. NetKeep dispatches one
technical UUID at a time through its persistent queue and enforces the global,
site, retry, and cooldown policy.

## Requirements

- A Linux server using `amd64` or `arm64`.
- Docker Engine 25 or newer.
- Docker Compose plugin 2.24 or newer.
- TCP ports 80 and 443, plus UDP port 443, available on the host.
- Persistent storage sized for the expected configuration history.
- A DNS record pointing to the server when automatic HTTPS is required.

An encrypted host disk or volume and a firewall that limits the panel to
administrative networks are strongly recommended.

## Verified installation

On a new host, review the [published releases](https://github.com/lrqnet/NetKeep/releases/latest)
and choose a stable tag with the required fixes. Run this block in Bash with
curl, jq, sha256sum and Cosign installed. Enter the exact tag when prompted.
The commands check the signature, Compose digest and images before starting
the stack. They require a new directory and an unused Compose project named
`netkeep`. For an existing installation, follow the [upgrade guide](docs/UPGRADE.md).

```bash
(
  set -euo pipefail
  read -rp 'TAG (vX.Y.Z): ' tag
  [[ "$tag" =~ ^v[0-9]+[.][0-9]+[.][0-9]+$ ]]
  base="https://github.com/lrqnet/NetKeep/releases/download/$tag"
  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  for file in compose.yaml update-manifest.json update-manifest.sigstore.json; do
    curl -fsSLo "$stage/$file" "$base/$file"
  done
  cosign verify-blob \
    --certificate-identity="https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/$tag" \
    --certificate-oidc-issuer=https://token.actions.githubusercontent.com \
    --bundle "$stage/update-manifest.sigstore.json" "$stage/update-manifest.json"
  digest="sha256:$(sha256sum "$stage/compose.yaml" | cut -d' ' -f1)"
  jq -es --arg v "${tag#v}" --arg d "$digest" 'length == 1 and
    (.[0] | .schema == 1 and .version == $v and .compose_sha256 == $d)' "$stage/update-manifest.json"
  unset NETKEEP_IMAGE NETKEEP_OXIDIZED_IMAGE NETKEEP_UPDATER_IMAGE COMPOSE_FILE COMPOSE_PROFILES
  sudo mkdir -m 0755 /opt/netkeep
  cd /opt/netkeep
  sudo install -m 0644 "$stage/compose.yaml" compose.yaml
  sudo docker compose -f compose.yaml --profile '*' config --images | sort -u > "$stage/images"
  jq -r '.images[]' "$stage/update-manifest.json" | sort -u > "$stage/signed-images"
  diff -u "$stage/signed-images" "$stage/images"
  sudo docker compose -f compose.yaml up -d --wait
  sudo docker compose -f compose.yaml ps
)
```

Open `http://YOUR-SERVER-IP` in a browser. The first accepted account becomes
the installation owner, but registration requires the ownership token shown
only by this local server command:

```bash
cd /opt/netkeep && sudo docker compose exec app php artisan netkeep:installation-token
```

The token is invalidated after the owner is created. Public registration is
disabled immediately afterward.

No `.env` file is required. During first startup, NetKeep generates application
and database credentials, encryption keys, and internal tokens in protected,
separated Docker volumes. The web application uses a non-privileged PostgreSQL
role. Migrations, Oxidized configuration, sandbox, and Git repositories are
prepared automatically.

Only ports 80 and 443 are published. PostgreSQL and the Oxidized API remain
available exclusively inside the Docker network.

For detailed production requirements, HTTPS behavior, volume descriptions, and
health checks, read the [installation guide](docs/INSTALL.md).

## First setup

After creating the owner account, the authenticated setup assistant guides you
through:

1. organization name, logo, language, and timezone;
2. canonical HTTPS URL or domain;
3. collection interval and timeout defaults, with live risk warnings;
4. full-backup retention.

When a domain is configured and its DNS points to the server, Caddy obtains and
renews the HTTPS certificate automatically. After setup, safe mode blocks
password and passkey login over HTTP by IP. The IP page remains available for
recovery instructions; insecure login is an owner-only dangerous exception
with a separate five-minute session.

## Basic usage

1. Create an encrypted credential profile under **Credentials**.
2. Review or create the vendor, physical model, and Oxidized driver under
   **Catalog** and **Models**.
3. Add a device with its address, site, group, transport, schedule, and
   credential profile.
4. As an owner or administrator, verify its resolved destination, driver,
   credential, and SSH fingerprint, then approve it.
5. Run the first collection from the device page after reviewing the manual
   collection warning. The request is dispatched immediately while the
   persistent scheduler remains a fallback.
6. Open **Collections** on the device page to follow the safe timeline, inspect
   retries, and diagnose failures. A raw diagnostic is always manual, isolated,
   reauthenticated, audited, and may expose credentials.
7. Open **Configurations** from the device list to inspect permanent Git
   versions, compare changes, search, or download a configuration. A collection
   is only considered successful after NetKeep confirms its Git version.
8. Configure operational channels under **Notifications**.
9. Configure encrypted backups and private Git mirroring under
   **Data protection**.

NetKeep never deletes historical configurations when a device is disabled or
soft-deleted.

## Operations and security

- Create and verify a complete encrypted backup before every upgrade.
- Never remove Docker volumes during a normal update.
- Keep S3 buckets and Git mirrors private.
- Enable TOTP 2FA or passkeys for privileged accounts.
- Store recovery passwords or key files outside the NetKeep installation.
- Review advanced Ruby models before publishing them; they execute code inside
  the isolated Oxidized container.
- Keep Telnet, arbitrary Ruby, unreviewed drivers, and HTTP/IP login disabled
  unless the documented risk is accepted.
- The updater is the only service with Docker socket access. It has no network,
  accepts only official signed manifests, and still has host-root-equivalent
  privileges; protect the installation directory and Docker host accordingly.
- Treat short intervals, high timeouts, retries, and high concurrency as load
  on production equipment, not merely panel performance settings.
- Treat diagnostic traces as credentials: view them only when necessary, never
  attach them to public issues, and let the automatic 24-hour purge complete.
- Test restoration regularly instead of treating an uploaded backup as proof
  of recoverability.

Follow the dedicated guides for
[upgrades](docs/UPGRADE.md),
[restoration](docs/RESTORE.md),
[administration](docs/ADMINISTRATION.md),
[the REST API](docs/API.md),
[MCP clients](docs/MCP.md), and
[architecture](docs/ARCHITECTURE.md).

## Development

The full local stack can be built without using the published image:

```bash
git clone https://github.com/lrqnet/NetKeep.git
cd NetKeep
docker compose -f compose.yaml -f compose.dev.yaml up -d --build --wait
```

The first build may take several minutes while PHP extensions and frontend
assets are compiled. Later builds reuse Docker's cache.

See [development and local testing](docs/DEVELOPMENT.md) for isolated ports,
native development, automated checks, and test commands. Release maintainers
should also read the [image publishing guide](docs/RELEASE.md).

## Support

| Need                                                                                | Channel                                                                                       |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Community questions, reproducible bugs, and feature requests without sensitive data | [GitHub Issues](https://github.com/lrqnet/NetKeep/issues)                                     |
| Commercial implementation, migration, or operational support                        | [support@netkeep.dev](mailto:support@netkeep.dev)                                             |
| Security vulnerabilities                                                            | [Private GitHub Security Advisory](https://github.com/lrqnet/NetKeep/security/advisories/new) |

Community support is provided on a best-effort basis and has no SLA. Commercial
conditions, availability, and response times are agreed directly by email.
Never send real credentials, device configurations, database dumps, or backup
archives through a public issue.

## Community and license

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md), the
[Code of Conduct](CODE_OF_CONDUCT.md), and the
[Security Policy](SECURITY.md) before opening an issue or pull request.

NetKeep's original code is distributed under the
[GNU Affero General Public License v3.0](LICENSE). Modified installations made
available over a network must provide their corresponding source code. Oxidized
remains licensed under Apache-2.0; its notices are preserved in
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

Created and maintained by
[Lucas Quaresma](https://github.com/lrqnet)
([keep@netkeep.dev](mailto:keep@netkeep.dev)).
