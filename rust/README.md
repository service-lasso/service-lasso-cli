# Rust service-lassoctl migration (#109–#113)

Build with `cargo build --locked --manifest-path rust/Cargo.toml`. The executable
is `rust/target/debug/service-lassoctl` (or your `CARGO_TARGET_DIR`), with no Node,
shell or helper dependency. Existing Node release packaging remains authoritative.

The Rust CLI supports private compatible config/connection commands, shared TUI
profiles and the complete Core read inventory: instance status/inspect; operator
discovery/services/detail/availability/operation; logs, all five form kinds,
graph, stack-runtime, health-samples, inbox/queue/audit; service list/operation.
See `--help` and the root README for connection/profile authentication options.
Guarded mutation commands, local authoring and static completion are documented
below. Distribution migration remains separate.

New operator reads preserve the existing selection limits/defaults, explicit
cursors and closed DTOs. They refuse malformed UTF8/duplicates/unsafe numbers,
unknown fields, invalid availability/time/IDs and mismatched service selections;
responses are capped at 262144 bytes. Older reads retain the 1 MiB cap. There is no
automatic pagination. Read requests are GET-only, bypass environment proxies,
refuses redirects and has a five-second timeout. HTTPS uses certificate validation.

Both default and `--json` output match Node's two-space JSON, including numeric
formatting and integer-property order. A failure has empty stdout and exit 1;
stderr contains a stable safe error code and HTTP status where applicable.
Redirect rejection matches Node's core_unreachable result and never replays a
credential. Credentials remain environment-only and are never printed in errors.

Proof (build the Node reference once with Node 22 `npm ci && npm run build`):

```
python3 rust/tests/read_contract.py --bin <absolute-executable>
python3 rust/tests/profile_contract.py --bin <absolute-executable>
python3 rust/tests/read_parity.py --bin <absolute-executable>
```

The parity controller compares both actual executables against one isolated HTTP
server; the Rust child has empty PATH and a disposable HOME. Successful stdout is
compared byte-for-byte; failures compare exit, empty stdout, safe error codes and
no credential/body leakage. These fixtures do not qualify production remotes,
Windows/macOS Rust runtime, live migrations, publication or releases. Core's
unchanged rust/api/tests/recovery.py remains a separately named integration proof.

## Guarded mutations (#112)

`operator preview <service> <action>` displays the validated public Core plan and
its server-issued confirmation. `operator execute <service>` requires
`--plan-id`, `--idempotency-key`, `--confirmation-id`, `--confirmation-response`,
`--expected-revision` and `--confirm`. `operator run <service> <action> --confirm`
obtains a bound available plan and uses its confirmation once with an OS-random
key; it hides confirmation material. `operator cancel <operation> --confirm`
reports Core's requested/unsupported/too-late result without inventing an outcome.

Execute/run support `--wait --timeout <1..600 seconds>` (default 60); timeout
requires wait. Polls bind the original operation/service/action/correlation and
one total deadline. There is no mutation retry or implicit cancellation. Terminal
failed/cancelled/unknown readbacks go to stdout with exit 1; succeeded/skipped
exit 0. Transport failure leaves the outcome uncertain: inspect Core's operation
history before submitting new work; explicit retries retain the original key.

`service register` accepts the existing repo/tag/commit/manifest-hash/key flags
and requires `--confirm`. Only registration sends the separate ordinary
`SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN`; shared local-admin profiles keep their
header on all requests. `service remove <id> --confirm [--timeout <seconds>]`
uses Core's closed retain-data form and bound preview, then waits for the original
operation. Core alone chooses eligible artifacts; config/userdata/backups/logs
and private recovery stay retained. An unavailable removal prints its safe form
under `--json` and returns exit 1. Explicit preview alone may display the required
server confirmation phrase. No credential or confirmation input appears in errors.

The client sends fixed GET/POST routes, refuses retries and redirects, caps
mutation inputs at 65536 bytes and JSON responses at 262144 bytes, and projects
only known public preview/operation/cancellation/registration fields. It never
fetches releases or installs/removes local files itself. Proof:
`python3 rust/tests/mutation_contract.py --bin <absolute-executable>` compares
actual Node/Rust HTTP behavior, plus native-only adversarial privacy checks.
These are generated loopback fixtures, separate from real backend/platform,
publication and release qualification. Existing Node packaging stays default.
## Local authoring and static completion (#113)

`service template` and `service init <id> --dry-run` report the existing template
identity gate without creating a project. The ordinary template admission catalog
is empty: a caller-authored local bundle or environment setting cannot enable
production creation. Local roots must satisfy the checksum-bound source admission,
closed metadata, archive inventory, payload bytes and mode contract first.

The Rust materializer rejects existing destinations and observed redirected
ancestors before writing, creates each file exclusively, preserves canonical
admitted bytes and ignores ambient helper overrides. Ancestor checks are preflight
checks; they do not establish concurrent hostile rename resistance. Controlled
proof uses a separate example embedding one fixed fixture admission, never the
ordinary executable's catalog.

`completion bash|zsh|powershell` emits static source snapshots checked against the
Node command declarations. It reads no Core/config/credential/dynamic identifier
state. Regenerate after command changes with a Node build followed by
`node scripts/rust-completion.mjs --write`; CI rejects stale snapshots.

Additional isolated proofs:

```
cargo build --locked --manifest-path rust/Cargo.toml --example authoring_fixture
python3 rust/tests/authoring_contract.py <absolute-target>/debug/examples/authoring_fixture
node scripts/rust-completion.mjs
python3 rust/tests/completion_contract.py
```

The authoring fixtures and available-shell trials do not admit a production
template or qualify publication or untested operating systems.

## Explicit Rust archive qualification (#114)

The existing Node SEA/portable publisher remains the distribution default. The
separate Rust recipe builds from a clean exact commit and locked Cargo inputs:

```
python3 -B scripts/package-rust.py --output /absolute/new-artifacts --version 0.1.0-dev.SHA7 --source-sha SHA40 --target linux-x64 --target-dir /absolute/private-target
```

Use one of `linux-x64`, `linux-arm64`, `win32-x64`, `win32-arm64`,
`darwin-x64` or `darwin-arm64` on a matching host. The output is a canonical
`service-lassoctl-VERSION-TARGET.tar.gz` or Windows `.zip`, `candidate.json` and
`SHA256SUMS.txt`. The archive has exactly the native executable and
`provenance.json`. Provenance records version, source, target, Rust toolchain,
Cargo lock and exact executable digest. The version is fixed at compile time;
a runtime `SERVICE_LASSO_CANDIDATE_VERSION` cannot replace it.

Verify with explicit producer-selected identity before extracting or launching:

```
python3 -B scripts/smoke-rust.py --directory /absolute/artifacts --expected-version VERSION --expected-source-sha SHA40 --expected-target linux-x64 --expected-archive-sha256 SHA256
```

This checks complete inventory, headers/architecture, metadata, bytes, sizes and
modes, then launches the held extracted client with empty PATH and private HOME.
The generated HTTP recipient and authoring/completion checks require no Node or
Go in the client environment. Host OS ABI libraries remain ordinary prerequisites.

The matching-host recipe composes two versions with the actual reviewed Core
catalog and native launcher:

```
python3 -B rust/tests/package_workflow.py --expected-target linux-x64 --output /absolute/new-proof --target-dir /absolute/private-target --core-source /absolute/pinned-core --expected-core-revision CORE_SHA40 --core-target-dir /absolute/private-core-target
```

It checks archive/input/native-header refusals, generated offline preparation,
actual catalog validation/reuse, tampered archive and matching-but-altered receipt
refusal, and relaunch of the retained prior artifact after failed replacement.
The catalog selection change is explicit in a disposable fixture; it is not an
automatic updater or live rollback. Production catalog admission continues to use
its externally selected SHA-256 pin. The isolated signature example generates an
ephemeral Ed25519 key and verifies exact digest evidence, wrong-key rejection and
changed-payload rejection. No production key or second catalog trust mechanism is
created. Fixture preparation is separate from public Rust release acquisition.

The six-host Rust archive workflow retains qualification evidence as CI artifacts.
It does not create a tag, publish a release, update a production catalog, or change
the installed default. Actual platform claims require that platform's passing job.

The qualification driver requires the declared matrix target and refuses a host
mismatch before Git/build work. A negative trial with empty PATH verifies no
archive or target cache is produced under a mismatched label.
