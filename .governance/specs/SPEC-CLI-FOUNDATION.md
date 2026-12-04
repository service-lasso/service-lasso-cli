# CLI foundation and Core compatibility

## Scope

Establish a Node.js TypeScript CLI with deterministic help, local configuration,
service-package scaffolding, and safe Core API read/mutation commands. This is
the active foundation slice of Issue #1, not a claim that the whole roadmap epic
is complete.

## Requirement groups

| Group | Foundation requirement | Current boundary |
| --- | --- | --- |
| CLI-CONNECTION | Select a Core origin using flag, environment, named saved configuration and a local default; when a local-admin token is configured, send it only to HTTPS or loopback HTTP, and reject redirects before a request can cross origins. | Named origin profiles are implemented locally with flag > environment > profile/default precedence. Credentials remain environment-only; Core identity-provider profiles await the Core contract. |
| CLI-AUTHORING | Create a non-destructive, caller-selected package starter from a pinned service-template identity. | The generic materializer accepts only source-owned versioned admissions and archive-held bytes; no accepted template tuple is currently admitted. |
| CLI-8-CANONICAL-AUTHORING | Materialize a complete accepted template bundle only after its immutable tag, archive and contract checksums, complete inventory/modes, provenance and catalog admission validate. | The compiled primary gate embeds the matching SEA and confined writer and is the sole materialization authority. Linux executes sealed kernel memfd bytes. Darwin requires a verified `SF_IMMUTABLE` leaf and parent, including denial of an already-open writer, and relative launch from the held immutable directory; it fails closed when non-interactive privilege or flag readback is unavailable. Windows uses `NtCreateFile` relative to held no-reparse ancestor/leaf handles, protected owner-only DACLs, retained no-write/no-delete image handles, and a held live-process object for named-pipe admission. An unlink, DACL, chmod, hash/readback, owner-wide endpoint, later pathname open, mutable Unix socket pathname, PID value, or unsynchronised child-state snapshot alone is not that proof. Unix gates pass a connected private socket descriptor directly to the SEA and retain the other endpoint; there is no routable listener to replace. Each launch also creates a fresh inherited runtime capability: gate and SEA prove it in both directions, so neither a package-readable private key nor a self-signed ambient greeting is authority. The Windows staged writer is started only by its protected exact staged path; it is never selected through `PATH`. Every admission is serialized with held child termination state and a commit guard; a request admitted while the child is live is distinct from one presented after child exit, and no implementation claims an impossible atomic process lifetime. Linux uses the child pidfd, Windows the held process object, and Darwin a registered kqueue process event for the original child. Each gate grants exactly one schema-closed materialization request. The SEA never spawns a helper by a re-resolvable pathname. POSIX writer semantics remain held-descriptor `openat`/`mkdirat`, owned temporary candidate and exclusive absent-destination commit. Windows writer semantics remain `NtCreateFile` relative to held handles with `OBJ_DONT_REPARSE`, `FILE_OPEN_REPARSE_POINT`, and a verified protected owner-only DACL for each project object. A package fails closed if this execution or IPC contract is unavailable. `provenance.json` remains archive evidence only. The owner catalog remains empty: package tests may use a controlled already-admitted bundle, but must never fabricate a production admission or publication approval. |
| CLI-REGISTRATION | Register an allowlisted released service and reconcile its actor-scoped durable operation. | Issue #18 consumes Core `develop` `387726b` / merged #1464 through `POST /api/runtime/actions/importService` and `GET /api/operator/operations/{operationId}`. It sends only repo, tag, full commit, manifest SHA-256, idempotency key and `confirm: true`; Core remains authoritative for allowlisting, provenance, identity, permission, audit and durable state. Caller-local paths, staged bytes, transfer, install and lifecycle remain outside this slice. |
| CLI-OPERATIONS | Read status and services; invoke supported lifecycle actions with local confirmation. | Read and lifecycle routes are unit-tested transport adapters only until Core publishes the exact API/version/permission contract. |
| CLI-REAL-CORE-ACCEPTANCE | Exercise the compiled CLI against an explicitly selected authenticated Core-shaped HTTP endpoint using only public read routes, and classify fixture proof separately from live-Core proof. | Issue #14 adds a loopback fixture contract for `instance inspect` and `service list`. The fixture proves environment-only Bearer transport and secret-safe failures, but no live Core credential or supported runtime is available in this repository. |
| CLI-REAL-CORE-LOCAL-READ | Exercise the compiled CLI against the explicitly supplied actual Core revision using only loopback public read routes. | The run requires `SERVICE_LASSO_CORE_EXPECTED_REVISION`, checks the checked-out Core against it before import, starts a disposable Core at port `0` with temporary workspace and service roots, then verifies `instance inspect --json` and `service list --json`. It is direct local read proof only: no service is started, registered, installed, or mutated; no remote identity-provider flow, release, deployment, or GA claim follows. |
| CLI-AUTOMATION | Never prompt, separate stdout from stderr and keep errors secret-safe, including when a transport implementation throws an error. | Implemented for this slice; durable operation identifiers, waits, cancellation and idempotency await Core. |
| CLI-COMPLETION | Emit deterministic, read-only PowerShell, bash and zsh completion source for the declared CLI command tree. | Issue #24 owns static completion generation. Candidates derive from Commander declarations, never inspect Core, configuration, credentials, service identifiers or the filesystem, and stop suggesting options after `--`. |
| CLI-DISTRIBUTION | Produce an exact, checksum-bound candidate that a clean Node 22 consumer can install without colliding with Core's local-runtime executable. | Issue #26 owns standalone `service-lassoctl` SEA executables. Issue #30 owns the source-only protected development-candidate publisher that combines the portable package archive and those three native archives without rebuilding after acceptance. Provider settings, dispatch, public release bytes, Core packaging, deployment and GA remain separate evidence gates. |

The capability matrix is the operation-to-contract record. The Core compatibility
note records the command ownership decision and the dependencies that must close
before a complete create-to-running-service workflow can be implemented.

## Acceptance

1. `--help` and invalid input are clear, stable and non-interactive.
2. A configurable Core URL has an environment override and a local config file.
3. `service init` produces a minimally valid service-package starter without
   overwriting an existing directory.
4. `instance status` and `service list` use Core's public read endpoints.
5. Lifecycle mutations require `--confirm` and use the public lifecycle route.
6. Unit tests cover parsing, config precedence, scaffold safety, API errors and
   mutation confirmation.
7. The installed external command does not shadow Core's `service-lasso`
   executable.

## Distribution

`service-lassoctl` ships as a plain Node 22.23.2 single-executable (SEA) binary for Windows x64, Linux x64/arm64 and macOS arm64/x64, built on matching GitHub-hosted runners, smoke-tested with Node absent from `PATH`, and published with SHA-256 checksums alongside the portable Node 22 package. Stable releases come from `main` (marked Latest); candidates are dispatched from `develop`.

## Framework decision traceability

Issue [#20](https://github.com/service-lasso/service-lasso-cli/issues/20) resolves Issue #1's framework-comparison acceptance for this foundation: Commander, Cobra, Kong and clap are evaluated in `docs/decisions/ADR-001-cli-framework.md`. The selected current direction is TypeScript/Commander. This does not claim a standalone binary, shell completion, cross-platform release acceptance, or the full Issue #1 workflow. Any language migration or native-binary commitment must start as a new bounded issue and update this specification before implementation.
