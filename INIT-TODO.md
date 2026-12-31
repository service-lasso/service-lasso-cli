# Bootstrap checklist

- [x] Source-independent `develop` baseline with governance and the foundation specification.
- [x] Named origin selection: flag/environment/profile precedence; credentials stay environment-only.
- [x] Read-only Core status, identity, capabilities and service discovery.
- [x] Confirmed lifecycle requests and operator/v2 preview → execute → operation readback → cancel.
- [x] Released-service registration and operation readback.
- [x] Static shell completion (PowerShell, bash, zsh).
- [x] Plain Node SEA binaries for Windows x64, Linux x64/arm64, macOS arm64/x64 and a portable Node 22 package.
- [x] Stable releases from `main` (marked Latest) and manual `develop` candidates.
- [ ] Accepted `service-template` release so default `service init` output can be enabled (#8).
- [ ] Authenticated remote connections, transfer/install and remaining Issue #1 workflows.

- [ ] #93 / CLI-93-1..5: bounded closed operator/v2 read commands, unused v1 reader removal, real pinned-Core acceptance and normal reviewed develop delivery.
- [x] CLI #94 stamp and smoke the stable portable version (SPEC-CLI-PORTABLE-E2E).

- [x] #95 shared TUI profile JSON: SPEC-CLI-SHARED-PROFILE; focused source and actual CLI/TUI/Core contract proof passed.
- [x] CLI #92 ship bounded operator waits and confirmed one-step execution (SPEC-CLI-DURABLE-OPERATIONS).
- [x] #109 Rust unattended read migration: SPEC-CLI-RUST-READS R109-1..6.

## CLI #110 Rust profiles
SPEC-CLI-RUST-PROFILES R110-1..5: compatible private saved configuration, shared TUI profile admission, environment-only credentials and hermetic transport denial proofs. No live migration/publication.

## Rust CLI #111 read parity
Active SPEC-CLI-RUST-READ-PARITY R111-1..5 ports complete Core read command inventory, closed operator DTO admission and machine output with actual Node/Rust hermetic comparison. No mutation or publication authority.

## Rust CLI #112 guarded mutations
Active SPEC-CLI-RUST-MUTATIONS R112-1..8: server-authoritative confirmed actions, bounded original-operation wait and retain-data registration/removal. Contract work proceeds independently; shared Rust integration depends on #111 landing. No default, live-data or publication changes.
## Rust CLI #113 authoring and completion
SPEC-CLI-RUST-AUTHORING R113-1..5: canonical admitted local template materialization, confined collision/link refusal, blocked default identity and static shell completion parity. #112 reviewed candidate is an isolated development dependency; its protected landing precedes #113 qualification. No production admission or publication.
## Rust CLI #114 artifact qualification
SPEC-CLI-RUST-PACKAGING R114-1..6: explicit native Rust archives, exact catalog identity, generated detached digest evidence and offline installer/launch/previous-artifact proofs. Existing Node defaults and production catalog trust remain.

## CLI #121 awaiting approval auto-approve and trust commands
Active SPEC-121 R121-1..5: explicit `--auto-approve` on execute/run/register, clean `awaiting_approval` surfacing, trust certificate/service reads and confirmed approve/revoke/insecure mutations in TypeScript and Rust with positive/negative contract tests. No silent approval, live-data or publication authority.

## CLI #123 Core trust contract parity
Active SPEC-123 R123-1..3: align both CLI trust clients with Core v1 request and response shapes; verify positive and negative contracts using hermetic fixtures.
