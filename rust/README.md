# Rust service-lassoctl migration (#109–#111)

Build with `cargo build --locked --manifest-path rust/Cargo.toml`. The executable
is `rust/target/debug/service-lassoctl` (or your `CARGO_TARGET_DIR`), with no Node,
shell or helper dependency. Existing Node release packaging remains authoritative.

The Rust CLI supports private compatible config/connection commands, shared TUI
profiles and the complete Core read inventory: instance status/inspect; operator
discovery/services/detail/availability/operation; logs, all five form kinds,
graph, stack-runtime, health-samples, inbox/queue/audit; service list/operation.
See `--help` and the root README for connection/profile authentication options.
Mutation, local authoring, completion and distribution migration remain separate.

New operator reads preserve the existing selection limits/defaults, explicit
cursors and closed DTOs. They refuse malformed UTF8/duplicates/unsafe numbers,
unknown fields, invalid availability/time/IDs and mismatched service selections;
responses are capped at 262144 bytes. Older reads retain the 1 MiB cap. There is no
automatic pagination. Every request is GET-only, bypasses environment proxies,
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
