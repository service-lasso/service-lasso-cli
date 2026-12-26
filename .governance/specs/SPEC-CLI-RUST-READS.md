# SPEC-CLI-RUST-READS — #109

Active development contract: add a parallel Rust `service-lassoctl`, without changing
Node packaging, publication, release or deployment gates.

- R109-1: locked standalone executable, help/version, no subprocess/runtime lookup.
- R109-2: require explicit `--core-url` numeric loopback HTTP origin; reject credentials,
  paths, queries, fragments, names and remote addresses before network activity.
- R109-3: environment-only `SERVICE_LASSO_CORE_TOKEN` Bearer authentication;
  optional environment-only `SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN` admin header;
  reject whitespace/control credentials and never report credentials or server bodies in errors.
- R109-4: preserve direct JSON values for `instance status`, `operator discovery`,
  `operator services`, `operator detail <id>`, `operator availability <id>` and
  `service list`, including operator/v2 envelope validation and data extraction.
- R109-5: GET-only, redirect refusal, bounded connect/read timeout and body size;
  failures produce empty stdout, safe stderr and exit 1.
- R109-6: prove all routes and failure cases with isolated HTTP and empty PATH;
  coordinate unchanged Core `rust/api/tests/recovery.py` proof with integration owner.

Backlog mapping: issue #109 maps to R109-1..6. Numeric-only loopback intentionally
bounds this migration stage; named profiles and remaining commands are separate parity work.

## Candidate evidence

Locked offline build and Clippy `-D warnings` passed on Linux. Direct executable
`read_contract.py` passed all six routes with empty PATH plus denial, redirect
(non-replay), malformed JSON/envelope, oversized body, timeout, unreachable Core,
unsafe origin, invalid token and unsupported mutation cases. No hosted runtime,
publication or release claim follows from this isolated HTTP evidence.

The distinct coordinator review accepted runtime candidate
`10b25da339827f03532c841589fc1ae6f4b0f460`. Unchanged Core recovery.py
passed all six commands using that binary; worker replacement preserved the
service and terminal, and measured uptime increased. Coordinator owns retained
hashes/logs under `_verification/rust-ga-2379/cli109.{sha,log}` in the Core parent
workspace. Existing Node 22 typecheck and regression suite passed: 97 passed,
four optional integration skips. An initial ambient-umask scaffold fixture
failure was resolved with umask 022 without runtime source changes. PR #115
tracks required hosted checks and normal develop integration. Windows/macOS
Rust runtime qualification and remaining CLI commands remain outside #109.
