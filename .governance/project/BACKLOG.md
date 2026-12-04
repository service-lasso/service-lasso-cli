# CLI delivery backlog

Current, bounded work for `service-lassoctl`. Native-owner, primary-gate,
qualification-receipt and protected-candidate gating was removed in #79/#80 and
#82; the CLI ships plain Node SEA binaries and a portable Node 22 package.

| Status | Issue | Requirement / next action |
| --- | --- | --- |
| Implemented | [#24](https://github.com/service-lasso/service-lasso-cli/issues/24) | Deterministic PowerShell, bash and zsh completion from the Commander tree. |
| Implemented | [#79](https://github.com/service-lasso/service-lasso-cli/issues/79) | Plain SEA builds for Windows x64, Linux x64/arm64, macOS arm64/x64; `release-main.yml` publishes a stable release marked Latest; `release.yml` publishes `develop` candidates. |
| Implemented | [#22](https://github.com/service-lasso/service-lasso-cli/issues/22) | Durable operator/v2 workflows against real Core (preview, execute, operation readback, cancel). |
| In progress | [#1](https://github.com/service-lasso/service-lasso-cli/issues/1) | Authenticated connections, remote transfer/install, remaining lifecycle and durable-operation reconciliation. |
| Blocked on template release | [#8](https://github.com/service-lasso/service-lasso-cli/issues/8) | `service init` needs a published, accepted `service-template` tag/archive/contract tuple; `--template-root` already materialises an accepted bundle. |
| Planned | — | Remove, inbox/history and logs once Core exposes the owning APIs. |
