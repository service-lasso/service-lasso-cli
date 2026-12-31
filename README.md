# Service Lasso CLI

`service-lassoctl` is an automation-first client for scaffolding service packages
and operating a running Service Lasso Core instance through its public HTTP
API.

## Development

```powershell
npm ci
npm test
npm run start -- --help
```

## Commands

```text
service-lassoctl config path
service-lassoctl config get core-url
service-lassoctl config set core-url http://127.0.0.1:17883
service-lassoctl connection set local http://127.0.0.1:17883
service-lassoctl connection set remote https://core.example
service-lassoctl connection use remote
service-lassoctl --connection local instance status
service-lassoctl instance status
service-lassoctl instance inspect --json
service-lassoctl service list
service-lassoctl service remove <service-id> --confirm --timeout 60 --json
service-lassoctl operator services --json
service-lassoctl operator detail <service-id> --json
service-lassoctl operator logs <service-id> --search "ready" --limit 25 --json
service-lassoctl operator forms <service-id> config --json
service-lassoctl operator graph --limit 10 --json
service-lassoctl operator stack-runtime <service-id> --json
service-lassoctl operator health-samples <service-id> --json
service-lassoctl operator inbox --service <service-id> --filter unread --json
service-lassoctl operator queue --service <service-id> --json
service-lassoctl operator audit --service <service-id> --action service.start --json
service-lassoctl operator availability <service-id> --json
service-lassoctl operator preview <service-id> <action-id> --json
service-lassoctl operator execute <service-id> --plan-id <id> --idempotency-key <key> --confirmation-id <id> --confirmation-response "<phrase>" --expected-revision <revision> --confirm [--auto-approve] --json
service-lassoctl operator run <service-id> service_start --confirm [--auto-approve] --wait --timeout 60 --json
service-lassoctl operator operation <operation-id> --json
service-lassoctl operator cancel <operation-id> --confirm --json
service-lassoctl service template --json
service-lassoctl service init <service-id> --directory ./lasso-example --dry-run --json
service-lassoctl --connection remote service register --repo service-lasso/lasso-node --tag v1.0.0 --expected-commit <40-lowercase-hex> --expected-manifest-sha256 <64-lowercase-hex> --idempotency-key <opaque-key> --confirm [--auto-approve] --json
service-lassoctl --connection remote service operation <sro_operation_id> --json
service-lassoctl trust certificates --json
service-lassoctl trust services --json
service-lassoctl trust approve <service-id> --confirm [--auto-approve] --json
service-lassoctl trust revoke <publisher-id> --confirm --json
service-lassoctl trust insecure <service-id> --execution on --updates off --reason "<reason>" --confirm --json
service-lassoctl completion powershell
service-lassoctl completion bash
service-lassoctl completion zsh
```

Core resolution is deterministic: `--core-url`, then `SERVICE_LASSO_CORE_URL`, then
the selected `--connection` / `SERVICE_LASSO_CONNECTION` / saved default, then the
legacy saved origin and local default. Named connections store only Core origins;
credentials remain environment-only. Mutation commands always
require `--confirm`; the CLI does not prompt or silently mutate Core.

Lifecycle actions (`service_start`, `service_stop`, `service_restart`,
`service_install`, `service_configure`, `update_check`, `update_download`) go
through `operator preview` and `operator execute`; there is no
`service start|stop|restart` command. `operator execute` takes the service id
plus every server-issued value from the preview (`planId`,
`confirmation.id`, `confirmation.phraseKey` as `--confirmation-response`, and
`expectedRevision`) and `--confirm`. It returns once Core accepts the operation.
`operator run` obtains the preview and required confirmation from Core and
executes once after explicit `--confirm`. Either command accepts `--wait` to
read the terminal result, with an optional `--timeout` of 1–600 seconds
(60 by default). A failed, cancelled, unknown or timed-out operation exits
nonzero. Read the original operation with `operator operation <operation-id>`. See
[docs/durable-operator-workflows.md](docs/durable-operator-workflows.md).

`operator execute`, `operator run` and `service register` also accept an
explicit `--auto-approve` flag (default false). The CLI never approves a service
silently. Without the flag, a Core `409 awaiting_approval` response exits with
error code `awaiting_approval` and a hint to approve the service or re-run with
`--auto-approve`. With the flag, execute/run first request Core trust
auto-approval (`approvalMethod: "auto_approved"`) and stop without executing if
Core rejects it (for example `certificate_expired` or `publisher_revoked`).
Registration adds `autoApprove: true` to its request only when the flag is
passed.

The `trust` commands expose Core trust and certificate state. `trust
certificates` lists certificate kind, status, expiry timestamp, days remaining
and expiry status; `trust services` lists each service's approval status,
certificate expiry status and insecure flags. `trust approve`, `trust revoke`
and `trust insecure` are mutations and require `--confirm`; none prompts.
`trust insecure` records the supplied execution/update flags and reason.

`service remove <service-id>` is the Core #1543 retain-data removal flow. It
reads the removal form and reports why Core did not grant a revision (for
example `service_running`, `service_protected`, `service_has_dependents`,
`platform_unsupported` or `permission_denied`). With `--confirm` it shows the
preview categories that are removed versus retained, asks Core to preview
`service_remove_retain_data`, submits only Core's issued plan and confirmation,
then polls the durable operation to a terminal readback. Removal never deletes
anything client-side: Core detaches the registration and retains the complete
original service tree in private custody. `--timeout` defaults to 60 seconds.
The command never prompts, and it never executes without `--confirm`.

`service register` is the bounded released-service registration contract from
Core `develop` `387726b` / merged #1464. It sends only an allowlisted
repository/tag, full expected commit, manifest SHA-256, idempotency key and
server confirmation to Core. Inject `SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN`
through a secret environment mechanism; the CLI sends it only in
`x-service-lasso-admin-token`, never accepts it as an argument, saves it, or
prints it. HTTPS is required outside loopback. `service operation` performs
actor-scoped durable readback. These commands have no caller filesystem,
staged-byte/transfer, install, lifecycle, deployment, release or GA behavior.

For a remote Core whose policy accepts local-admin-token authentication, inject
`SERVICE_LASSO_CORE_TOKEN` through the CI secret mechanism and use an HTTPS
Core URL. The token is sent as a Bearer credential, is never accepted as a
command-line argument, and is never saved in the local config file or printed
by the CLI. The CLI rejects a token for non-loopback HTTP origins; its local
`http://127.0.0.1:17883` default remains supported. `instance inspect` reads
the documented Core health, instance, and capability endpoints without
mutation.

Issue #14 adds an executable fixture-contract acceptance check for these
operator reads and `service list`: it runs the compiled CLI against an explicit
loopback HTTP fixture with `SERVICE_LASSO_CORE_TOKEN`, verifies the Bearer
request, and verifies that an authentication rejection exposes neither a token
nor a response body. This is direct evidence for the CLI-to-HTTP fixture
contract only. It is not live Core, remote-authentication, release, or GA
acceptance; that needs a supported authenticated Core endpoint and separately
authorised credentials.

`service init` accepts an already-acquired immutable template bundle through
`--template-root` only when its complete tuple exactly matches a versioned,
owner-controlled CLI admission entry. It verifies duplicate-free closed
metadata, bounded archive members and modes, payload equality, checksums,
provenance and catalog identity before it creates a caller-selected absent
directory. `--dry-run` performs that verification and reports the full file
list without writing. A locally assembled tuple cannot create its own admission.
The command never registers, installs, starts, or contacts Core.

Without `--template-root`, `service template --json` exposes the current
template gate. The observed `service-template` `develop` source is
`bdeb24b84f97e702372ccbcba0794ce30888ad53`, contract `1.0.0-dev`, digest
`05162aa2966c3656d5809050398ebaeba354ee6639f51b047464bc6a383324cb` and
contract-file SHA-256 `95e022bf381deb1096f42a0699c4f8f0cfed996670b9d6f0655792d6e41c0f0e`.
It has no accepted immutable candidate tag, archive tuple, or catalog identity,
so the default command fails closed without creating files. That external
artifact gate blocks direct generated-project/Core qualification, not the
generic accepted-bundle implementation.

Service Lasso Core retains the `service-lasso` executable for its local-runtime
operator workflows. This package intentionally installs `service-lassoctl` and
does not provide a `service-lasso` alias. See the [Core compatibility
contract](docs/core-compatibility.md).

## Foundation scope and machine contract

The CLI implements deterministic local configuration, non-destructive
authoring scaffolds, Core status and discovery, and the operator/v2 lifecycle
workflow (preview, confirmed execute, durable readback, cancel) against a real
Core. It also exposes bounded operator/v2 logs, forms, graph, stack runtime,
health samples and inbox/queue/audit reads. Retain-data service removal is
implemented through the Core #1543 operator/v2 removal contract, including a
bounded `--wait`; shared TUI profiles remain separate work (issue #95). The portable Node 22 package and native SEA executables
for each platform are both published; see the [capability matrix](docs/capability-matrix.md)
for the exact boundary.

## Releases

Every push to `main` runs `.github/workflows/release-main.yml` (Release CLI). It
tests on Linux, Windows and macOS, builds a plain Node single-executable (SEA)
`service-lassoctl` on each native runner (Windows x64, Linux x64/arm64, macOS
arm64/x64), smoke-tests each executable with Node removed from `PATH`, adds the
portable Node 22 archive, writes `SHA256SUMS.txt`, and publishes a GitHub
release marked Latest. `.github/workflows/release.yml`, dispatched manually on
`develop`, publishes the same assets as a `cli-v<version>-candidate-<sha>`
prerelease.

Native archives contain the `service-lassoctl` executable and its
`provenance.json`; no Node install is needed. The portable package needs Node 22
or newer, for example:


```sh
mkdir service-lasso-cli && tar xzf service-lasso-cli-node22.tar.gz -C service-lasso-cli
npm install --global --install-links ./service-lasso-cli
service-lassoctl --version
```

For `--json` command results, JSON is written to stdout. Diagnostics and errors
are written to stderr; the initial error format is a stable `Error [code]:`
line and all command failures exit non-zero. Core response bodies are never
echoed, because they can contain operator-sensitive data.

This repository does not publish packages, releases, or deployments from local
development commands.

## Shell completion

`completion` writes a deterministic shell script to stdout. It derives only
subcommand and declared option names from the installed CLI command tree. It
does not contact Core, read saved configuration or credentials, inspect paths,
or suggest service IDs and option values. Once `--` appears, completion returns
no candidates. The generated zsh bootstrap uses `compinit -i -D`: it ignores
insecure completion paths and suppresses `.zcompdump` writes. `-D` may still
read an existing dump.

Save and load the script with the shell's ordinary startup file:

```powershell
service-lassoctl completion powershell | Out-File -Encoding utf8 "$HOME/.service-lassoctl-completion.ps1"
. "$HOME/.service-lassoctl-completion.ps1"
```

```sh
service-lassoctl completion bash >> ~/.bashrc
# or, after `autoload -Uz compinit && compinit` in ~/.zshrc:
service-lassoctl completion zsh >> ~/.zshrc
```

In CI, generate and syntax-check the source without evaluating it or invoking
Core:

```sh
service-lassoctl completion bash > service-lassoctl-completion.bash
bash -n service-lassoctl-completion.bash
service-lassoctl completion zsh > service-lassoctl-completion.zsh
zsh -n service-lassoctl-completion.zsh
```

### Core provider release manifest

Root `service.json` is the source template for the on-demand `@cli` provider (platforms `win32-x64`, `win32-arm64`, `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`). Like every Service Lasso template service, each stable and candidate release publishes a stamped `service.json` asset: `scripts/stamp-service-json.mjs` sets the release version and exact tag, concrete archive names and download URLs, each archive's SHA-256 and a `SHA256SUMS.txt` checksum reference; the manifest is itself listed in `SHA256SUMS.txt`. CI and the release workflows validate it with Core's `validateServiceManifest` (`scripts/validate-service-json.mjs`). Core installs the native SEA archive for its matching OS and architecture; there is no daemon lifecycle.

### Shared TUI connection profiles

Use the same metadata-only file in both clients:

```json
{
  "defaultProfile": "local",
  "profiles": {
    "local": {
      "url": "http://127.0.0.1:17883",
      "tokenEnv": "SERVICE_LASSO_API_TOKEN",
      "authMode": "local-admin"
    },
    "remote": {
      "url": "https://core.example",
      "tokenEnv": "CORE_OAUTH_TOKEN",
      "authMode": "oauth-bearer",
      "scopes": ["service-lasso:read"]
    }
  }
}
```

`service-lassoctl --connections ./connections.json --profile local operator services --json`
and `service-lasso-tui --connections ./connections.json --profile local` select
the same target. The file is read-only; put credential values only in the named
process environment variables. Unknown fields, including inline tokens, are
rejected. Neither client obtains a credential from this file.

Both clients recognize `SERVICE_LASSO_CONNECTIONS_CONFIG` for the file path and
`SERVICE_LASSO_API_PROFILE` for selection; there is no implicit shared file path.
The CLI's `--profile` wins over that selection environment and `defaultProfile`.
`--core-url`, then `SERVICE_LASSO_API_URL`, override the profile URL; URL path
prefixes are retained. `--token-env`, then `SERVICE_LASSO_API_TOKEN_ENV`, override
`tokenEnv`, whose fallback is `SERVICE_LASSO_API_TOKEN`.

Omitted `authMode` preserves the TUI's `local-admin` identity and sends only
`x-service-lasso-admin-token`. Explicit `oauth-bearer` sends only `Authorization`.
Non-loopback profiles require HTTPS, explicit OAuth mode and the general read
scope before credentials are read. Declared scopes are metadata; Core validates
the credential and every permission. Legacy CLI credentials and saved connections
remain available when shared mode is absent; they are never merged into shared
profile credentials. Do not combine explicit `--connection` with shared profiles.

The opt-in `tests/shared-profile-contract.test.js` exercises the actual CLI and
original TUI resolver/client against one owned Core using one file. Supply exact
`SERVICE_LASSO_CORE_DIR`/`SERVICE_LASSO_CORE_EXPECTED_REVISION`, a separately owned
clean `SERVICE_LASSO_SHARED_PROFILE_TUI_PROBE_ROOT` clone and `SERVICE_LASSO_GO`.
Its temporary dedicated probe is removed afterward; this contract proof does
not qualify a clean TUI binary or any native/published artifact.

### Bounded operator reads

`operator logs` accepts `--stream combined|stdout|stderr|declared`, `--search`
(up to 256 UTF-8 bytes), `--limit` (1–50, default 25) and `--cursor`.
`operator graph` admits 1–10 groups per page. Inbox, queue and audit admit
1–25 rows with `--limit` / `--cursor`; `--service` selects a service. Inbox
`--filter` uses all/unread/updates/system/workflow/service/errors/hidden;
queue uses all/open/acknowledged/deferred (default open), and audit uses
all/success/failure/denied/skipped plus optional exact `--action`.

`operator forms <id> config|setup|action|update|removal` only reads the public
form; it never submits it. Current scalar config/metadata forms are validated,
and unsupported future field/catalog schemas fail safely. `operator stack-runtime`
accepts zero to 25 distinct service IDs; `operator health-samples` requires one
to 25. A genuine empty sample window remains empty and does not trigger a probe.

Every new read validates the closed envelope and DTO before printing. Raw
responses are capped at 262144 bytes, reject invalid UTF-8/duplicate JSON keys,
and enforce nesting, value, string and page limits. Commands return one page;
follow an opaque cursor explicitly. Error output contains safe status metadata,
never Core response bodies. These commands use operator/v2; unused v1 setup,
health and dependency adapters were removed in #93.

### Rust connection/profile migration (#110)

The parallel Rust binary supports `config path`, `config get core-url`,
`config set core-url <origin>`, `connection list`, `connection set <name> <origin>`
and `connection use <name>`. It shares `~/.service-lasso-cli/config.json` with
Node, preserves saved connections during updates, and writes private atomic files.
`--connection` / `SERVICE_LASSO_CONNECTION` select a saved target. Explicit URL,
`SERVICE_LASSO_CORE_URL`, selected/default connection, saved URL and the loopback
default apply in that order. Explicit and saved targets support HTTP(S) origins; credential transport requires
verified HTTPS or loopback.

Use `--connections <file> --profile <name>` for the same read-only JSON profiles
as the TUI. `SERVICE_LASSO_CONNECTIONS_CONFIG` and `SERVICE_LASSO_API_PROFILE`
provide defaults. `--core-url` / `SERVICE_LASSO_API_URL` override the selected
profile URL; base paths are preserved. `--token-env` /
`SERVICE_LASSO_API_TOKEN_ENV` / profile `tokenEnv` select the environment credential
(default `SERVICE_LASSO_API_TOKEN`). Local-admin profiles send the admin header;
OAuth profiles send Bearer. Remote shared profiles require verified HTTPS,
explicit `oauth-bearer` and `service-lasso:read`. Ordinary token transport requires
HTTPS or loopback. Shared profiles reject a separate local-admin credential.
Credentials are never accepted in profile files, saved by these commands or
included in errors. Redirects and proxy forwarding are disabled. Core remains
the authority for credential issuance/revocation; rejected credentials fail safely.

Proof: `cargo test --locked --manifest-path rust/Cargo.toml` and
`python3 rust/tests/profile_contract.py --bin rust/target/debug/service-lassoctl`.
These isolated fixtures do not migrate live data or qualify remote production,
Windows/macOS runtime, publication or releases.

### Rust Core read parity (#111)

Rust now supports `instance inspect`, `operator logs`, all five `operator forms`
kinds, `graph`, `stack-runtime`, `health-samples`, `inbox`, `queue`, `audit` and
read-only operator/service operation lookup in addition to the initial reads.
Selection flags, paging defaults and closed DTO validation follow the Node
commands above; no cursor is followed automatically. New operator responses are
bounded to 262144 bytes and reject malformed/duplicate/unsafe JSON or source and
schema substitutions before output. Both output modes match Node's pretty JSON
number and key-order rules. Redirect denial reports core_unreachable without
credential replay. `rust/tests/read_parity.py` compares actual Node/Rust processes
for every Core read command; local authoring/mutation/packaging remain separate.

### Rust guarded mutations (#112)

The parallel Rust executable supports `operator preview`, confirmed
`execute`, `run` and `cancel`, bounded `--wait --timeout`, released-service
registration and retain-data removal. Commands consume Core's exact plan,
confirmation, revision, idempotency and operation authority. They never retry a
mutation or turn uncertain transport/unknown completion into success. See
`rust/README.md` for flags, failure readbacks and the isolated proof command.
The separate ordinary local-admin credential is registration-only; shared local
profiles retain their auth mode. Node distribution and release defaults remain.
### Rust local authoring and completion (#113)

The parallel Rust executable preserves the template identity gate for
`service template` and `service init <id> --dry-run`. The ordinary source-owned
admission catalog remains empty, so a local bundle cannot authorize its own
creation. Admitted materialization preserves the canonical inventory and bytes,
rejects collisions and observed path redirection, and never executes an ambient
helper override. Its ancestor check is a preflight check, without a concurrent
hostile rename guarantee. `completion bash|zsh|powershell` emits static source
checked against the declared Node command tree; no Core or user state is read.
See [Rust proof commands](rust/README.md) for the separate fixed-admission fixture.
Existing Node distribution remains the default.

### Parallel Rust archives (#114)

The explicit Rust archive recipe preserves canonical executable names and six
catalog target keys, checks exact source/lock/version identity and packages only
the native executable plus provenance. A matching-host verifier checks the full
archive inventory and executes the extracted client with Node and Go absent from
PATH. Controlled qualification also exercises detached digest signatures and the
actual Core catalog's offline verification and retained-prior behavior.

See [Rust artifact commands](rust/README.md) for these development proofs. Existing
Node publication defaults and externally pinned catalog admission remain. The
recipe publishes no release and provisions no production signer or catalog entry.
