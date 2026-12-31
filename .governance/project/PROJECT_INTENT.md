# Project intent

`service-lasso-cli` is the keyboard-first, automation-friendly client for
creating Service Lasso service packages and operating a running Service Lasso
Core instance through its public HTTP API.

The CLI must be safe by default: it must not print credentials, must not
silently issue mutations, and must make the target Core URL explicit and
configurable.

The external binary is `service-lassoctl`. It consumes Core's operator/v2 and
lifecycle-operation HTTP contracts; it does not recreate Core lifecycle
semantics, authorization, confirmation, or operation storage. Core keeps its own
`service-lasso` executable.

Distribution is a plain Node 22 single-executable (SEA) binary per platform
(Windows x64, Linux x64/arm64, macOS arm64/x64) plus a portable Node 22
package, built, smoke-tested, checksummed and published by GitHub Actions.


Development #93 / CLI-93-1..5 adds closed, bounded operator/v2 reads against exact Core b637eee9, retaining existing connection/entrypoint behavior and GET-only semantics.
CLI #94 binds the stable portable package version and executable output to the
same release identity used for native artifacts. The publisher smokes the
extracted portable tarball before publication.

CLI #95 / SPEC-CLI-SHARED-PROFILE shares the existing TUI metadata-only connection
file read-only, preserving environment-only credentials and explicit auth identity.
CLI #92 provides bounded waits and a confirmed one-step operator flow using
Core preview and durable readback authority.

CLI #109 adds a parallel, locked Rust executable for unattended numeric-loopback
reads (SPEC-CLI-RUST-READS R109-1..6). Existing published Node distribution and
release gates remain authoritative until full migration parity is qualified.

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

CLI #123 / SPEC-123 aligns both trust clients with Core v1 request and response contracts using hermetic verification.
