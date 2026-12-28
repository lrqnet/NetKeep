# NetKeep Oxidized 1.0.0

The runtime uses unmodified models and HTTP input from the official image
pinned in `Dockerfile.oxidized`. The NetKeep image revision in `version.txt`
also covers the reporter and sandbox controller. The release workflow checks
the Compose references against this file before publishing.

`upstream.json` records the upstream gem checksum, the expected engine and
web versions, and SHA-256 values for the core files the NetKeep adapter
patches (node list, node, worker, hooks, HTTP source, Git output, SSH and
Telnet input) and the models covered by earlier backports. The build verifies
the installed files offline. They match the `1.0.0` tag of the upstream
repository. A version mismatch fails the build instead of
overwriting the upstream code. The FTD dependency rubyzip 3.10.1 is verified
before installation. The base image also includes the Debian copy of
rubyzip 2.3.2. The regression runner checks the active gem after loading the
models and fails unless Ruby selected 3.10.1.

## Regression tests

The model-tests target runs a subset of the upstream 1.0.0 tests: models,
HTTP input, node list, worker, binary encoding and configuration-block
refinements. Fixtures match that tag. Coverage instrumentation is excluded from
the test helper. The final runtime does not include the test suite.

`spec/web_contract_spec.rb` uses Rack requests against oxidized-web 0.19.0
and the Oxidized 1.0.0 node list, worker and hook environment builder.
The source, job result and output are synthetic. No listener, device
connection or reporter process is needed.

In the upstream contract, `GET /reload` with `Accept: application/json` returns the plain text
`reloaded list of nodes`. A successful `PUT /node/next/<name>.json` returns
`["ok"]` even when the node is running and the request is ignored. Reload
replaces node instances and discards pending request flags. A running job
retains its original hook identity, while the new node can lack its result.
`GET /nodes.json` exposes the latest job times and status without an attempt
identifier. Use the hook identity to correlate the exact attempt.

The default image command loads `production.rb` and the version-checked
NetKeep adapter. The sandbox controller loads `sandbox.rb` with the
upstream queue. Both launchers redact source records in node loading
errors and suppress variables in node listings. The gem files remain
unmodified. The Rack suite also exercises the adapter against an in-memory
feed parsed by the real HTTP source.

During a production reload, a tagged pending request keeps its queue
position only for a unique, unchanged node with the same approval HMAC.
The adapter drops pending requests on removal, target or credential change,
missing revision, or a bootstrap node. An already started device connection
may finish, but its result stays detached from a replacement node with a
different approval. Existing installations need the revision-bearing NetKeep
node feed to retain pending work across reloads.

For tagged jobs the production API exposes `last.netkeep_run_uuid` until the
next request clears the result. Untagged jobs have no such field. The API
omits variable values, approval tokens and raw request metadata.

```sh
docker build -f Dockerfile.oxidized --target model-tests -t netkeep-oxidized:model-tests .
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --cpus 2 --memory 768m --pids-limit 96 \
  --ulimit cpu=180 --ulimit fsize=10485760 --tmpfs /tmp:size=64m \
  --entrypoint /usr/bin/env netkeep-oxidized:model-tests \
  -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp timeout 240 ruby /tests/run.rb
```

## Oxidized 1.0.0 compatibility

- Device output is binary (ASCII-8BIT). Guided models emit binary literals for
  non-ASCII prompts, comments and filters. Raw custom models need the same
  treatment, for example `"é".b`.
- Upstream removed the `supermicro` model. The adapter maps it to `edgecos`
  in both engines, as the 0.38.1 shim did. A local model named
  `supermicro.rb` still takes precedence.
- The node list matches nodes by group and name. NetKeep names nodes with the
  device UUID, and the adapter keys pending work by group and name too. A
  group change drops a pending request.
- A failed source reload keeps the current node list instead of stopping the
  engine. With `interval: 0`, the engine collects only nodes that NetKeep
  requests explicitly.
- oxidized-web 0.19.0 still receives the node list through the legacy path,
  deprecated upstream until June 2027. Replace it with
  `Oxidized::Extensions::API` before that removal.

## NetKeep transport scope

Automatic collection uses SSH or explicitly enabled Telnet. VSOL uses SSH.
NetKeep blocks both HTTP models in the device workflow and in the production
and sandbox node feeds, including previously approved devices. The block also
applies when unreviewed drivers are enabled. Refresh the engine node list
after an upgrade to discard any previously cached records.

The upstream [FTD exporter](https://github.com/ytti/oxidized/blob/1.0.0/lib/oxidized/model/ftd.rb)
deletes an existing export on the equipment before starting. It asks for an
unencrypted export, downloads it, then deletes the file. Its default filename
is `oxidized.zip`. The [PAN-OS API model](https://github.com/ytti/oxidized/blob/1.0.0/lib/oxidized/model/panos_api.rb)
places credentials and API keys in query strings. The
[HTTP input](https://github.com/ytti/oxidized/blob/1.0.0/lib/oxidized/input/http.rb)
can log those URIs during debugging. Neither model receives lab credentials.

## Isolated PAN-OS lab check

Use a disposable, explicitly authorized lab only. Production always disables
the check. Set `APP_ENV=lab`, `APP_DEBUG=false`, `NETKEEP_LAB_PANOS_API=true`
and list the authorized literal IP addresses in the comma-separated
`NETKEEP_LAB_PANOS_API_IPS` setting. An empty list disables the check.
For automated tests and local development the same opt-ins apply.

Open the editor over HTTPS as an owner or administrator. The lab device must
already have current SSH approval for the built-in `panos` model, a single
approved IP address and no hostname. Confirm your password and authorization.
Supply a dedicated read-only XML API key each time. The certificate must
chain to a trusted CA and include the approved IP in its subject alternative
names. Revoke the lab key after testing.

The application sends a single HTTPS POST to the approved IP on port 443,
with [header authentication](https://docs.paloaltonetworks.com/ngfw/api/api-authentication-and-security).
It requests [active configuration](https://docs.paloaltonetworks.com/ngfw/api/pan-os-xml-api-request-types-and-actions)
using `type=config`, `action=show`, `xpath=/config`. No redirects, proxy,
shared device credentials, diagnostic trace, Git commit or collection status
updates are used. The response limit is 4 MiB. The editor displays the byte
count and SHA-256 of the serialized configuration element. The audit trail
records the outcome and successful byte count. Disable request-body and
credential logging on lab proxies. Actual firmware compatibility and
certificate validation on physical equipment remain unverified.
