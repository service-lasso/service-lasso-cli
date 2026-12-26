# SPEC-CLI-RUST-MUTATIONS — #112

Active Development. Depends on merged #110 profiles and #111 reads/transport.
Reference: src/index.ts, src/operator-execution.ts, src/core-client.ts and
SPEC-CLI-DURABLE-OPERATIONS CLI-DURABLE-001..013. Node distribution stays default.

- R112-1: add operator preview/execute/run/cancel, optional bounded wait, service
  register/remove and operation readback without recreating Core authorization,
  lifecycle, confirmation, idempotency, plan/revision or operation storage.
- R112-2: no caller-selected method/route/arbitrary body. Send only each command's
  declared wire fields. Explicit execute/run/cancel/register require --confirm
  before network effects. Preview remains server validated and nonexecuting.
  Removal may read its form before confirmation but never submits without it.
- R112-3: run consumes exactly one matching available capability and mutation
  binding, current revision, then the bound preview/confirmation and a fresh
  OS-random idempotency key. Do not print its phrase/ID. Explicit preview may
  display only validated public preview/confirmation fields needed for execute.
- R112-4: execute sends caller's exact plan, confirmation, revision and key once.
  No mutation retry, redirect, credential replay or automatic stale refresh.
  HTTP auth/stale/conflict/denial and uncertain transport loss remain failures;
  reconciliation reads the original operation or uses the same supplied key.
- R112-5: wait accepts1..600 seconds (default60) only with --wait, binds original
  operation/service/action/correlation, monotonic updatedAt and terminal outcome.
  Bound each HTTP poll and200ms interval by one total deadline; never resubmit.
  Emit terminal readback then nonzero for failure/cancel/unknown; succeeded and
  skipped succeed. Timeout returns a safe reconciliation hint, not implicit cancel.
- R112-6: registration validates release repo/tag/full commit/manifest hash/key;
  environment-only admin header and Core-owned actor operation schema. Conflict
  readbacks remain data, and no client release fetch/install occurs.
- R112-7: retain-data removal consumes the closed six-category form, unavailable
  reason, matching revision/plan/action and confirmation, submits exactly once
  then waits on the original operation. Preserve config/userdata/backups/logs/
  recovery; Core alone decides artifact removal. JSON result includes safe form,
  preview and terminal readback; default output preserves reviewed preview text.
- R112-8: retain #109–#111 admission/TLS/auth/timeout/size and secret-safe errors.
  Hermetic positive/negative executable proof compares Node wire/output semantics,
  covers confirmation/stale/auth/idempotent replay/no retries/timeout/wrong identity/
  unavailable cancellation/removal/registration and preserves unrelated fixtures.
  Distinct exact candidate review, locked Rust/Node22 checks, actual required CI,
  normal develop merge and exact postmerge proof precede clean closure.

Backlog #112 maps R112-1..8. Initial contract/fixtures may advance independently
in the issue worktree; shared Rust main/transport integration follows #111
merge and fresh develop integration. No live data, migration, publication,
deployment, release or default distribution change is authorized.

## Contract staging

The independent generated HTTP fixture first proves Node's current request and
output contract, before Rust integration. It includes explicit preview, confirmation
zero-effect denial, execute/replay, same-operation wait and failure/timeout,
identity substitution, single uncertain transport attempt, stale/unavailable
one-step plans, unavailable cancellation, registration and retain-data removal.
No Rust mutation result is claimed by this reference-only phase. The incidental
Node registration presentation property is excluded from semantic wire comparison;
it is not a typed registration input. Shared main/transport files remain untouched
until #111 lands.

Independent mutation-module and mock-contract source may be staged in this
isolated worktree while #111 checks run; only final shared entrypoint/HTTP wiring
and full executable parity wait for the actual dependency landing. This grants
no runtime mutation or live-data authority beyond the hermetic fixture contract.

## Independent module proof checkpoint

Eight locked Rust module proofs pass: local confirmation/timeout denial, stale
availability stopping before preview/effect, OS-random key and exact bound
confirmation reuse, explicit preview public projection, original-operation/deadline
polling and terminal projection, identity substitution, contradictory capability/
removal availability denial, and unknown terminal without resubmission. All-target
Clippy and format pass. A fixture macro compile error was corrected before any
passing result was claimed. The31-case actual Node reference contract remains
separate; no Rust HTTP mutation or executable qualification is claimed yet.

Public response projections follow the existing Core builders in
src/server/operator-v2.ts: twelve-field operation and three-field cancellation
metadata. Nonwaiting accepted records and explicit preview omit unknown private
fields. The Node reference fixture now passes34 cases, including requested,
unsupported and too-late cancellation results. Eight module proofs and strict
all-target Clippy still pass; final executable wiring is pending #111 landing.

## Landed dependency integration

#111 landed as b3abc8e52ac6f0a7a1844bbe7719d910034826e7. Signed integration
18f3bb0 preserves both governance entries and both Cargo dependencies. Shared
main/HTTP wiring now uses fixed GET/POST paths, explicit retry refusal,
262144-byte duplicate-free UTF8 JSON responses and bounded fixed-field requests.
Ordinary registration admin headers remain registration-only; shared local-admin
profiles retain their authenticated header on all calls. Operation readback now
validates and projects the existing twelve-field DTO and requested identity;
the retained read fixture uses the actual DTO instead of its earlier minimal stub.
No Node default/distribution, remote authority or live data changes.

Final wiring aligns the separate ordinary admin header with Node on reads as
well as writes; shared local-admin profiles remain unchanged. Input collection
uses args_os to refuse malformed Unicode without echoing sensitive arguments.
Actual executable parity initially found the harmless no-confirmation/empty-target
preview case too strict; its public projection now accepts the existing Core DTO.
Fixture privacy proofs cover unknown top/nested response fields and malformed
arguments separately from paired Node/Rust comparisons. Registration409 is
accepted only when it supplies the existing typed conflict operation; all other
HTTP/stale/confirmation failures remain non-retrying errors.

## Final candidate proof

All locked build/test, all-target Clippy and format checks passed on Linux.
The actual Node22.23.2/Rust HTTP proof passes49 paired semantic wire/stdout/stderr
cases plus6 native-only privacy/projection/invalid-Unicode cases. It covers
registration409 conflict records, stale confirmation/revision/idempotency context,
post-submission authorization loss, pending/terminal/deadline polling, uncertain
single submission, no-confirmation preview, all cancellation dispositions and
retain-data removal. Retained six-read/profile proofs and184 exact read comparisons
pass, including literal PRIVATE-TOKEN.REFERENCE environment lookup. Node22/umask022
typecheck and97 regressions pass with4 optional integration skips. Raw command
receipts are retained in ../_verification/cli112/candidate-proof.log outside Git.
These are generated executable HTTP fixtures, not production/native-platform,
published package, live migration or GA qualification. Distinct exact-head review,
required hosted checks, merge and exact integrated proof/closure remain pending.

## Distinct review correction: initial accepted receipt custody

Review of a61b03b found that initial accepted receipts were internally valid but
not bound to the requested service/action before wait, and wait did not require
kind accepted. A private Accepted type now admits kind plus requested service
and, for run/removal, the known action before any output or first poll. Wait only
accepts this admitted type. Explicit execute binds the service without inventing
an action absent from its public request. Valid-looking foreign initial service,
action and kind receipts now return failure with no operation polls or success.
Ten Rust module tests and49 paired mutation cases plus19 native privacy/binding
cases pass after the correction; the prior six-case privacy receipt remains
historical. No Core request field or authority was added.
