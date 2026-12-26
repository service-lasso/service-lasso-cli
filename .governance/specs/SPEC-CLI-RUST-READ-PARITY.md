# SPEC-CLI-RUST-READ-PARITY — #111

Active Development, dependent on #109/#110 and SPEC-CLI-V2-READS CLI-93-1..5.

- R111-1: preserve existing reads and add instance inspect, operator logs, five form
  kinds, graph, stack-runtime, health-samples, inbox/queue/audit, and read-only
  operator/service operations. Use the existing exact Core routes; GET-only,
  no auto pagination, no mutations, no authority changes.
- R111-2: match Node command selection defaults and limits, repeated service IDs,
  filter/query names, optional cursors, URL encoding and shared profile base paths.
  Reject invalid/unknown options and duplicate service selections before network activity; repeated command flags retain Node last-value behavior.
- R111-3: new operator read DTOs retain closed schemas, bound 262144-byte UTF8 JSON,
  reject duplicates/unsafe numbers/depth>16/value count>8192/unknown fields,
  validate time/ID/enum/availability and page/selected-service consistency.
- R111-4: deterministic JSON stdout with no envelope, empty stdout on failure,
  nonzero exit and safe stable error codes/HTTP statuses on stderr. Retain
  TLS/auth/profile/redirect/timeout bounds and no credential/body leakage.
- R111-5: hermetic Node-vs-Rust direct executable parity on complete read inventory,
  successful paging/DTOs plus malformed and adversarial failures. Retain #109/#110
  proofs, locked build/test/format/Clippy and Node22 regressions, distinct exact-head
  review, protected develop checks/normal merge and exact postmerge proof.

Backlog: #111 maps R111-1..5. Local template authoring, completion generation,
mutation/wait execution and packaging remain with their existing migration owners.
No live data migration, publication, deployment or release.

## Implementation/proof notes

The first compile found and corrected a delimiter error; strict Clippy then
required lifetime elision. The first Node/Rust comparison exposed the inherited
Rust redirect diagnostic mismatch (HTTP error versus Node core_unreachable).
Redirect denial now retains no replay while matching Node. Initial 164 direct
comparisons passed after that correction; expanded numeric/key-order/scalar
fixture proof and final qualification are pending. Raw stdout uses an established
ECMAScript number formatter plus Node integer-property ordering to preserve
JSON.stringify behavior; no JavaScript runtime is required by the Rust binary.

Expanded proof checks the otherwise-valid aggregate JSON value budget, duplicate
keys in valid envelopes/rows, every form scalar type and invalid value, repeated
command flags, actual numeric formatting and integer-key order. Failure stderr
is compared exactly for the closed reader/status/redirect cases. Final check
results are recorded below after candidate verification.

Exact stderr comparison additionally exposed Node's distinction between invalid
body acquisition/DTOs and JSON grammar admission. Rust now preserves that safe
non-JSON diagnostic separately, without returning parser or body detail.

## Final isolated candidate evidence

Linux locked build, cargo test, all-target Clippy -D warnings and format check
passed. Both retained #109/#110 executable proofs pass. The actual Node22.23.2
and Rust processes pass183 stdout/stderr comparisons over21 Core read commands,
including scalar forms, integer-property order/numeric formatting, explicit
pagination, duplicate valid envelopes/rows, aggregate value budget, malformed
UTF8/JSON/time/DTOs, selected-service substitution and every redirect status.
An expanded test corrected the initial assumption about missing Location:
Node refuses301/302/303/307/308 even without it, while300/304 remain HTTP errors.
Empty successful bodies preserve Node's {} parsing and downstream DTO admission.
Node22/umask022 typecheck and97 regressions passed,4 optional integration skips.
These are direct executable fixture results; actual production Core/native
Windows/macOS runtime/publication/release remain separately qualified gates.

Pre-PR long-decimal regression found serde_json's default float parser rounding
0.4162317740033691 differently from Node. Enable its float_roundtrip feature;
a deterministic1000-value actual Node/Rust regression now covers this boundary.
The earlier183-case review/proof remains historical; the corrected exact source
requires renewed distinct review before PR creation.
