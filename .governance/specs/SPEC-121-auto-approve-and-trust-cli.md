# SPEC-121 — Awaiting approval auto-approve and trust CLI

Active Development. Issue #121.

Reference: `src/core-client.ts`, `src/operator-execution.ts`, `src/index.ts`,
`rust/src/main.rs`, `rust/src/mutations.rs`, `rust/src/reads.rs`. Existing
operator/v2 lifecycle, confirmation, idempotency, response-admission and
distribution boundaries remain unchanged.

- R121-1: Core trust & certificate API coverage in both TypeScript and Rust:
  `trust certificates` reads `GET /api/v1/trust/certificates`; `trust services`
  reads `GET /api/v1/trust/services`; `trust approve <service-id> --confirm
  [--auto-approve]` posts `{ "approvalMethod": "operator" | "auto_approved" }`
  to `POST /api/v1/trust/services/<encoded-id>/approve`; `trust revoke
  <publisher-id> --confirm` posts to
  `POST /api/v1/trust/publishers/<encoded-id>/revoke`; `trust insecure
  <service-id> [--execution on|off] [--updates on|off] --reason <text>
  --confirm` posts explicit insecure-execution/insecure-updates flags and the
  reason to `POST /api/v1/trust/services/<encoded-id>/insecure`.
- R121-2: `trust approve`, `trust revoke` and `trust insecure` require
  `--confirm` before any network effect, matching every other CLI mutation.
  Certificate and service trust reads are read-only and support `--json`.
- R121-3: Explicit `--auto-approve` (default false) on `operator execute
  <service-id> ... --confirm`, `operator run <service-id> <action-id> --confirm`
  and `service register ... --confirm`. For execute/run it calls the trust
  approve endpoint with `approvalMethod: "auto_approved"` before the lifecycle
  action; a Core rejection (for example `certificate_expired` or
  `publisher_revoked`) stops before execution. For registration it adds
  `autoApprove: true` to the registration payload only when passed.
- R121-4: Without `--auto-approve` the CLI never calls approve silently. A Core
  `409` carrying error/code `awaiting_approval` surfaces a stable
  `awaiting_approval` error with an actionable hint to approve the service or
  re-run with `--auto-approve`, without exposing response bodies or secrets.
- R121-5: Positive and negative TypeScript and Rust hermetic tests cover
  approval ordering, rejection abort, registration payload, trust reads,
  confirmed trust mutations and confirmation denial. Static shell completion
  snapshots in `rust/src/completion/` stay aligned with the declared Node tree.
