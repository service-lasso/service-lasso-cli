# Durable operator workflows

`service-lassoctl` is an external HTTP client. It does not run services or
store lifecycle state. Set `SERVICE_LASSO_CORE_URL` and, when required by Core,
`SERVICE_LASSO_CORE_TOKEN`; credentials are never accepted as command flags.

With `--json`, result records are JSON on stdout. Diagnostics and errors are
stable text on stderr in the form `Error [code]: message`. Exit `0` means
Core answered the request (for `execute`, that the operation was accepted or
replayed); exit `1` means invalid input, a refused mutation, or an API error.
An accepted operation has not succeeded yet: its JSON `operation.status` is
`queued` or `running` until a later read shows a terminal status. Use
`operator operation` to read it separately, or add `--wait` to execute or run.
The wait defaults to 60 seconds. `--timeout <seconds>` accepts 1–600 seconds
with `--wait`. A failed, cancelled, unknown or timed-out operation exits 1.

```powershell
service-lassoctl operator availability demo --json
service-lassoctl operator preview demo service_start --json
# copy planId, confirmation.id, confirmation.phraseKey and expectedRevision from the preview
service-lassoctl operator execute demo --plan-id <planId> --idempotency-key deploy-demo-0001 --confirmation-id <confirmation.id> --confirmation-response "<confirmation.phraseKey>" --expected-revision <expectedRevision> --confirm --json
service-lassoctl operator operation <operation-id> --json
service-lassoctl operator cancel <operation-id> --confirm --json
service-lassoctl operator run demo service_start --confirm --wait --timeout 60 --json
```

`operator preview` takes the service id then the action id (`service_start`,
`service_stop`, `service_restart`, `service_install`, `service_configure`,
`update_check`, `update_download`). It calls Core without executing and
returns the server-issued plan and confirmation. `operator execute` takes the
service id only. It needs every server-issued value from that preview
(`--plan-id`, `--confirmation-id`, `--confirmation-response`,
`--expected-revision`), an explicit `--idempotency-key`, and `--confirm`. `--confirm` is not a permission or server-confirmation bypass.
On disconnect the CLI reports `uncertain`; do not submit a new mutation. Read
the returned operation ID, or repeat the identical request with the same server
idempotency key only when the server contract makes replay safe.

`operator run` obtains an availability revision, preview and confirmation
from Core, then submits once with a fresh idempotency key. Pass `--confirm`
to authorize that flow up front. The command reports the confirmed service
and action on stderr and keeps Core's confirmation phrase in memory.

The durable dependency is frozen at merged Core `develop`
`d6dc5558307f13c654194ddc944e3be40c940675`. Its tree is identical to the
reviewed `454d1590698a36194847755a4aabc4a59d6c5ec4` source. The focused transport fixture
proves only the CLI's request and safe-output boundary. CI run `36782380749`
observed four passing Ubuntu direct-Core tests at tested CLI implementation
`1458c5167fd5c525fb85744f68002cfec762b011`: the guarded, source-built Core
durable lifecycle journey; its explicit Core pin; the source-built Core read
journey; and its explicit read pin. This is direct Linux-hosted evidence against
the pinned source-built Core only. It is not fixture-only evidence, a packaged
Core result, release, deployment, cleanup receipt, or GA qualification. A
later documentation-only commit that records this binding is not the tested
implementation and has no claimed CI result until a separate natural CI
terminal record exists.

A separate local Windows attempt did not finish within its fixed 10-second
budget. Its terminal receipt and cleanup observation are
unobserved; this documentation does not reconstruct either result. The durable
test itself covers preview, changed-context rejection, start, same-key replay,
inspection, unsupported cancellation, and unrelated-service preservation.
Cancel, update and inbox coverage remain tracked by Core #1538, #1542 and
#1544. See `docs/acceptance/issue-22-evidence.md` for the safe,
structured evidence record and future-run schema.

## Retain-data service removal

`service-lassoctl service remove <service-id> --confirm [--timeout <seconds>] [--json]`
uses only the Core #1543 operator/v2 removal contract:

```powershell
service-lassoctl service remove demo --confirm --timeout 60 --json
```

It first reads `/api/operator/v2/services/<id>/removal-form`. An unavailable form
is reported with its reason code and the command does not preview or execute.
With `--confirm`, it shows the preview's removed versus retained categories and
effects, posts `service_remove_retain_data` with `input: { retainData: true }`,
and submits only Core's issued `planId`, `confirmation.id`,
`confirmation.phraseKey` and `expectedRevision`. It then polls the durable
operation to a terminal readback. Nothing is deleted client-side; Core detaches
the registration and retains the complete original tree in private custody.
There is no `--wait` flag because removal always waits, bounded by `--timeout`
(60 seconds by default).
