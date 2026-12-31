# CLI capability matrix

Compared with the TUI and Service Admin: [service-lasso-tui `docs/parity-matrix.md`](https://github.com/service-lasso/service-lasso-tui/blob/develop/docs/parity-matrix.md).

Latest verified immutable release: [2026.12.5-dff18f1 (GA)](https://github.com/service-lasso/service-lasso-cli/releases/tag/2026.12.5-dff18f1),
from exact source [`dff18f14ce3e55dca8d038fdf50c6a922e4c9277`](https://github.com/service-lasso/service-lasso-cli/commit/dff18f14ce3e55dca8d038fdf50c6a922e4c9277).
The #92–#95 changes below are included in this published, non-prerelease Latest
release. [Stable run 47544223859](https://github.com/service-lasso/service-lasso-cli/actions/runs/47544223859)
passed all platform tests, five native build/smoke jobs, portable version smoke
and manifest validation. All eight published asset digests and sizes verified;
downloaded Linux x64 native and installed Node22 portable versions match the tag.
Actual-Core contract evidence remains source-based where identified below.
Earlier GA `2026.12.4-5ecd827` is the historical baseline for retained older evidence.

This matrix binds issue [#1](https://github.com/service-lasso/service-lasso-cli/issues/1)
to the active `SPEC-CLI-FOUNDATION` slice. "Implemented" means covered by this
repository's focused tests, not a release or a claim that a remote runtime has
been qualified. See [Core compatibility](core-compatibility.md) for the
external-CLI/Core command boundary and the missing integration contracts.

## Framework decision boundary

Issue [#20](https://github.com/service-lasso/service-lasso-cli/issues/20) records the source-backed comparison of Commander, Cobra, Kong and clap. `ADR-001` retains TypeScript/Commander for the current slice. The choice does not complete any workflow below.

| Capability | Current evidence | Status / next owner |
| --- | --- | --- |
| Command tree, parsing and generated help | Commander 15, `src/index.ts`, and CLI tests exercise root/service help and confirmation failures. | Implemented foundation |
| Argument validation | Commander-required options plus application validation for origins, IDs and released-service references. | Implemented foundation |
| Stable JSON, stdout/stderr, exit codes | `--json` exists on current commands; application writes results to stdout and `CliError` diagnostics to stderr. The complete taxonomy and every required workflow test are incomplete. | Partial; Issue #1 automation contract |
| Shell completion | Issue [#24](https://github.com/service-lasso/service-lasso-cli/issues/24) provides deterministic PowerShell, bash and zsh completion generated from the declared Commander tree. It emits only command and option names; it does not query Core, config, filesystem state, credentials or service identifiers. | Implemented; bounded Issue #1 automation/documentation acceptance |
| Portable Node archive | The release workflows package `dist`, `package.json`, and README for a Node 22 consumer. #94 now stamps manifest and executable with the same release identity as native artifacts and smokes the extracted stable tarball before publication. | Published in GA `2026.12.5-dff18f1`; #94 native/portable versions verified |
| Native Windows/Linux/macOS binary | Node 22.23.2 SEA (`esbuild` bundle + `postject`, ad-hoc signed on macOS) built on matching runners for Windows x64/arm64, Linux x64/arm64 and macOS arm64/x64; each executable is smoke-tested with Node absent from `PATH`, and Linux also runs it against source-built Core. | Implemented; shipped in stable and candidate releases |
| Shared API-client opportunity with TUI | `CoreClient` is separate from parsing and accepts injected fetch. The authoritative sharing boundary is the versioned Core HTTP contract; a shared TypeScript package is possible only after TUI contract alignment. | Deferred architecture decision |

| Workflow | Status | Contract and boundary |
| --- | --- | --- |
| Configured Core origin and token | Implemented | `--core-url` > `SERVICE_LASSO_CORE_URL` > `--connection` / `SERVICE_LASSO_CONNECTION` / saved default > legacy saved config > local default. Saved connections contain only origins; `SERVICE_LASSO_CORE_TOKEN` is environment-only, never saved or printed, and may travel only over HTTPS or loopback HTTP. |
| Read Core health, identity and capabilities | Implemented | `GET /api/health`, `GET /api/runtime/instance`, and `GET /api/runtime/capabilities`; JSON-only response and safe HTTP-status errors. |
| List services | Implemented | `GET /api/operator/v2/services`; safe, read-only discovery. |
| Start, stop, restart, install, configure | Published in GA `2026.12.5-dff18f1` | Through operator/v2 only: `operator availability`, `operator preview`, `operator execute --confirm`, then `operator operation` for readback. There is no direct `POST /api/services/{id}/{action}` command. [#92](https://github.com/service-lasso/service-lasso-cli/issues/92) adds bounded `operator execute … --confirm --wait [--timeout <seconds>]` and `operator run <service-id> <action-id> --confirm [--wait] [--timeout <seconds>]`, using only Core-issued preview/confirmation values. Both actual Core durable acceptance tests passed on the reviewed product source promoted to this release. |
| Local authoring scaffold | Implemented accepted-bundle path; current qualification blocked | `service init --template-root` verifies an immutable candidate tag, archive/contract hashes, full inventory bytes/modes, provenance and catalog identity before materializing an absent caller-selected destination; `--dry-run` lists it without writes. The default current-template gate is source-only `1.0.0-dev` at `bdeb24b84f97e702372ccbcba0794ce30888ad53`, so it refuses default output and blocks direct generated-project/Core evidence until the owner publishes an accepted tuple. |
| Shared TUI connection profiles | Published in GA `2026.12.5-dff18f1`; #95 actual two-client source contract verified | Read-only metadata JSON selected by `--connections` / `SERVICE_LASSO_CONNECTIONS_CONFIG`; `--profile` / `SERVICE_LASSO_API_PROFILE` / `defaultProfile` choose the profile. `--token-env` / `SERVICE_LASSO_API_TOKEN_ENV` / profile `tokenEnv` select an environment-only credential (fallback `SERVICE_LASSO_API_TOKEN`, including literal dot/dash names); no token values are stored in JSON. Preserve local-admin versus OAuth identity, URL prefixes, remote HTTPS/OAuth/read admission and redirect refusal; legacy CLI connections remain separate. Actual CLI and original TUI resolver/client selected the same Core from one unchanged file. |
| Authentication and named connections | Partial | Named local and remote origin profiles are implemented. Released-service registration uses `SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN` only as `x-service-lasso-admin-token`, requires HTTPS outside loopback, and never stores or prints it. Core identity-provider profile contracts remain required. |
| Authenticated operator read acceptance | Fixture-contract verified | The compiled CLI reads health, identity, capabilities, and services from an explicit loopback Core-shaped HTTP fixture using only `SERVICE_LASSO_CORE_TOKEN`. Success and rejected-credential paths prove stable, secret-safe CLI behavior. This does not prove a live supported Core, remote identity-provider authentication, or GA readiness. |
| Direct local Core read acceptance | Implemented for pinned Core `develop` | Issue #16 runs source-built compiled `service-lassoctl` against source-built Core `d9e2ae799244317940c862fe1261dfd22b7bdda1`, a temporary service registry and a loopback port selected by Core. It directly proves the local read path for `instance inspect --json` and `service list --json` with an enabled, autostart-eligible service while Core startup is suppressed. It has bounded startup and visible cleanup failures. This is distinct from checksum-bound CLI candidate distribution evidence; it creates no durable runtime, token, registration, install, start, stop, restart, release or GA evidence. |
| Released-service registration and readback | Implemented contract slice | `service register` sends only allowlisted repo/tag/full commit/manifest SHA-256/idempotency key plus server confirmation to Core `POST /api/runtime/actions/importService`; `service operation` reads the actor-scoped durable operation. Core owns allowlisting, provenance, duplicate/conflict semantics, permission, audit and durable state. |
| Validate, transfer and install | Planned | Caller-local paths, staged bytes, remote acquisition, install/setup and lifecycle are outside the released-service registration route; no shared-path assumption is made. |
| Durable operation readback and cancel | Published in GA `2026.12.5-dff18f1`; bounded wait source contract verified | `operator operation <id>` reads and `operator cancel <id> --confirm` cancels when advertised (real-Core `tests/real-core-durable-acceptance.test.js`; GA smoke saw `too_late`). [#92](https://github.com/service-lasso/service-lasso-cli/issues/92) waits on the accepted operation ID only; `--timeout` requires `--wait`, bounds polling, and unsuccessful or timed-out outcomes return nonzero. |
| Durable external lifecycle operations | Implemented | Issue #22, delivered and exercised against real Core in CI and the GA smoke (preview, confirmed execute, idempotent replay, readback, cancel). |
| Operator read parity | Published in GA `2026.12.5-dff18f1`; #93 actual-Core source contract verified | Bounded closed logs, config/setup/action/update/removal form reads, graph, stack-runtime, health-samples and inbox/queue/audit. New readers consume only operator/v2, validate exact DTOs before output, and never submit a mutation. Actual compiled CLI proof pins Core `b637eee9491b97f968c0c1d76e572b8a783632ba` and passed on the reviewed product source promoted to this release; source fixtures are not native/runtime qualification. |
| Awaiting-approval and explicit auto-approve | Implemented contract slice (#121) | Without `--auto-approve`, Core `409 awaiting_approval` surfaces a stable `awaiting_approval` error with an actionable approve/`--auto-approve` hint and no silent approve call. Explicit `--auto-approve` on `operator execute`/`operator run` calls Core trust approve with `approvalMethod: "auto_approved"` before the lifecycle action and stops on rejection; `service register --auto-approve` sends `autoApprove: true` only when requested. |
| Trust and certificate CLI | Implemented contract slice (#121) | `trust certificates` and `trust services` read `/api/v1/trust/certificates` and `/api/v1/trust/services`; `trust approve`, `trust revoke` and `trust insecure` mutate Core trust only after `--confirm`. TypeScript and Rust commands share the same declared routes and payloads, with static completion snapshots refreshed. |
| Retain-data service removal | Implemented against Core #1543 operator/v2 removal contract | `service remove <service-id> --confirm [--timeout <seconds>] [--json]` reads the removal form, reports unavailable reasons, previews removed versus retained categories, submits only Core's issued `service_remove_retain_data` plan and confirmation, then polls the durable operation to a terminal readback. Removal never deletes client-side; Core detaches the registration and retains the original tree in private custody. |
| Remaining history/meta/variables/endpoints commands | Follow-on under #1 | #93 does not add these other command surfaces. |
| Checksum-bound CLI candidate distribution | Implemented | A manual workflow dispatch from `develop` produces an exact-version Node 22 package archive, immutable candidate record, and SHA-256 manifest. The archive is smoke-tested by clean consumers on Windows, Linux, and macOS. |
| Shell completion | Implemented | Issue #24 provides deterministic static-safe PowerShell, bash and zsh source derived from declared Commander commands/options. PowerShell applies ordinal literal-prefix filtering, including for wildcard and punctuation input; bash and zsh retain their literal-prefix checks. Its zsh bootstrap uses `compinit -i -D`, preserving insecure-path denial and suppressing `.zcompdump` writes; `-D` may still read an existing dump. The supported shell set is intentionally limited to PowerShell, bash and zsh; a Fish-completion review observation is out of Issue #24 scope, not a runtime claim. It is separate from native binaries, distribution and full Issue #1 completion. |
| Standalone binaries | Implemented | Native archives per platform with `provenance.json`, checksummed in `SHA256SUMS.txt`. |
| Core executable compatibility | Implemented foundation | This package installs `service-lassoctl`; Core retains `service-lasso` for its in-process, local-runtime CLI. |

## Safety properties in this slice

- Mutations require `--confirm` and are never prompted for.
- Result data uses stdout; diagnostic/error data uses stderr.
- HTTP response bodies are not copied into errors, logs, or test assertions.
- Scaffolding refuses an existing destination and does not contact Core.
- A client-side confirmation never substitutes for Core authentication,
  permissions, or server-issued confirmation requirements.
- Core #1541 / PR #1545 is a retained wrong-repository attempt, superseded by
  CLI Issue #22. Core #1538, #1542 and #1544 remain dependencies.


## #93 evidence and limits

`tests/operator-read-client.test.js` covers every new typed reader, exact routes,
source identity, invalid/extra fields, page bounds, duplicate JSON keys, malformed
UTF-8, oversized stream cancellation and safe permission/transport failures.
`tests/operator-read-commands.test.js` executes compiled commands and checks flags,
GET-only behavior and empty stdout on rejection. `tests/real-core-operator-reads.test.js`
is separately selected with `SERVICE_LASSO_CORE_DIR` and its exact expected SHA;
it verifies all read commands against actual Core stores and checks the original
manifest is unchanged. Health samples truthfully show a not-configured empty
window in that fixture; unit tests cover positive recorded sample DTOs.
The required Direct real-Core reads CI lane pins Core b637eee9 and retains its
existing read/durable/native assertions alongside the new read-command proof.
The independent manifest-validator pin and other native/portable gates are preserved.
