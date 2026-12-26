# CLI delivery backlog

Current, bounded work for `service-lassoctl`. Native-owner, primary-gate,
qualification-receipt and protected-candidate gating was removed in #79/#80 and
#82; the CLI ships plain Node SEA binaries and a portable Node 22 package.

| Status | Issue | Requirement / next action |
| --- | --- | --- |
| Implemented | [#24](https://github.com/service-lasso/service-lasso-cli/issues/24) | Deterministic PowerShell, bash and zsh completion from the Commander tree. |
| Implemented | [#79](https://github.com/service-lasso/service-lasso-cli/issues/79) | Plain SEA builds for Windows x64, Linux x64/arm64, macOS arm64/x64; `release-main.yml` publishes a stable release marked Latest; `release.yml` publishes `develop` candidates. |
| Implemented | [#22](https://github.com/service-lasso/service-lasso-cli/issues/22) | Durable operator/v2 workflows against real Core (preview, execute, operation readback, cancel). |
| Implemented | [#92](https://github.com/service-lasso/service-lasso-cli/issues/92) | One-step lifecycle wrapper and bounded `--wait` for operations (SPEC-CLI-DURABLE-OPERATIONS). |
| Implemented | [#93](https://github.com/service-lasso/service-lasso-cli/issues/93) | operator/v2 read commands the TUI uses (logs, forms, graph, stack-runtime, inbox/queue/audit). |
| Implemented | [#94](https://github.com/service-lasso/service-lasso-cli/issues/94) | Stable portable package and command report the release identity (SPEC-CLI-PORTABLE-E2E). |
| Implemented | [#95](https://github.com/service-lasso/service-lasso-cli/issues/95) | Read-only shared TUI profile JSON and environment-only credentials; actual two-client/Core contract verified (SPEC-CLI-SHARED-PROFILE). |
| In progress | [#1](https://github.com/service-lasso/service-lasso-cli/issues/1) | Authenticated connections, remote transfer/install, remaining lifecycle and durable-operation reconciliation. |
| Blocked on template release | [#8](https://github.com/service-lasso/service-lasso-cli/issues/8) | `service init` needs a published, accepted `service-template` tag/archive/contract tuple; `--template-root` already materialises an accepted bundle. |
| Planned | — | Remove, once Core defines a safe remote removal contract (Core #1543). |

Comparison with the TUI and Service Admin: [service-lasso-tui parity matrix](https://github.com/service-lasso/service-lasso-tui/blob/develop/docs/parity-matrix.md).

## Rust #110 connection/profile migration

#110 maps to SPEC-CLI-RUST-PROFILES R110-1..5: saved config/connection commands,
compatible precedence/shared TUI schema, environment-only authentication and
HTTPS/redirect/redaction boundaries. Source/isolated proof implemented; distinct
exact-candidate review and required develop checks/merge/postmerge closure pending.

## Rust CLI #111 read parity
Active SPEC-CLI-RUST-READ-PARITY R111-1..5 ports complete Core read command inventory, closed operator DTO admission and machine output with actual Node/Rust hermetic comparison. No mutation or publication authority.

## Rust CLI #112 guarded mutations
Active SPEC-CLI-RUST-MUTATIONS R112-1..8: server-authoritative confirmed actions, bounded original-operation wait and retain-data registration/removal. Contract work proceeds independently; shared Rust integration depends on #111 landing. No default, live-data or publication changes.
## Rust CLI #113 authoring and completion
SPEC-CLI-RUST-AUTHORING R113-1..5: canonical admitted local template materialization, confined collision/link refusal, blocked default identity and static shell completion parity. #112 reviewed candidate is an isolated development dependency; its protected landing precedes #113 qualification. No production admission or publication.
## Rust CLI #114 artifact qualification
SPEC-CLI-RUST-PACKAGING R114-1..6: explicit native Rust archives, exact catalog identity, generated detached digest evidence and offline installer/launch/previous-artifact proofs. Existing Node defaults and production catalog trust remain.
