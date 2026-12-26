# Standalone Rust archives and catalog qualification (#114)

## Scope and authority

Build explicit parallel Rust development artifacts. Preserve existing Node SEA
and portable publication defaults, canonical catalog names/platform keys and
out-of-band catalog SHA-256 admission. No publication, production signing key,
new production trust model, installed-default switch or live data migration.
#112/#113 reviewed candidates may compose in isolated development; normal
protected prerequisite landings precede final PR qualification.

## Requirements

- R114-1: build the canonical `service-lassoctl` / `.exe` executable with one
  compile-time version identity, from a clean exact source revision and locked
  Rust dependencies. Runtime environment cannot replace the built version.
- R114-2: retain six existing catalog platform keys, archive formats and asset
  names. Archive only the native executable and explicit provenance. Bind source,
  language/toolchain, Cargo lock, host, executable SHA-256, archive size/digest and
  exact inventory. Refuse wrong architecture, source/version mismatch, redirected
  input/output and overwrite. Build/package controllers may use Python/Rust;
  extracted client launch must work with Node and Go absent from PATH.
- R114-3: qualify archive extraction with complete inventory, size/hash/type/mode
  and target checks before launch. Reject malformed metadata, extra/missing/link/
  traversal members, checksum drift and wrong version. Preserve user files and
  do not reinterpret an unsigned local tuple as production catalog authority.
- R114-4: independently selected generated fixture Ed25519 key signs exact digest
  evidence only for controlled qualification. Exercise valid, wrong-key and
  changed-payload verification with the established ring implementation. This
  detached fixture signature is not catalog admission, a release key or a second
  production trust mechanism. Existing catalog uses its externally pinned SHA.
- R114-5: compose actual Core catalog/launcher verification against generated
  offline installation: exact archive and extracted inventory identity, verified
  reuse, refusal of tampered archive/payload/receipt and retention/relaunch of the
  prior verified artifact after a failed replacement. Use explicit source and
  disposable private cache, never installed user state. Distinguish generated
  offline preparation from actual network acquisition or production rollback.
- R114-6: host matrix builds and executes on supported Windows/Linux/macOS
  x64/arm64 runners. Record unavailable/failed platforms honestly. Run locked
  build/test/Clippy/fmt plus positive/negative direct artifact proofs and normal
  reviewed develop delivery. No publication permissions or workflow dispatch.

## Integration boundaries

The CLI owns artifact construction and evidence. Core owns catalog acquisition,
trusted services root, offline installer validation and launch. Reuse #2405's
reviewed private operator archive validation once available; do not change Core's
product-specific updater authority or its production catalog. Controlled fixture
preparation does not prove a published Rust release identity; that remains with
the release owner and Core #2384. Preserve every existing required CI check.

## Initial Linux observation

At signed source be5b73e112548b3968a86e570fd638b676a6eb84, the release-mode
Linux x64 archive c11da014fa61a413bd675658aa09a2b123b7d50a7c375d663fb08e8125a44a40
passed exact extraction/direct no-PATH smoke and 22 archive/input/native-header
refusals. The generated ephemeral signature passed valid/wrong-key/changed-payload
checks. Actual Core launcher source 8b87e90ca6dfb1caac03e41473a48206ccc7985d
validated that exact archive in a generated offline cache, reused it and ran the
Rust client for version/help/config/read calls with empty PATH. Six binding
refusals passed. These are initial controlled Linux observations; two-version
retention and six-host workflow results remain separate gates.

At fe9c111a664cef665b2fa15c0da5b2404c733b0c the complete matching-host Linux
recipe passed: two release archives and direct smokes, 22 negative/structural
cases, generated digest signatures, exact Core8b87e90c offline reuse, rejection
of altered archive and altered matching receipt/payload, and preserved prior
archive relaunch. No Node/Go was on either launched client's PATH. Evidence is
retained under `_verification/cli114/full-fe9c111`. Windows and macOS remain
hosted execution gates; Windows fixture checksum rewrites use explicit LF bytes
and a real junction-ancestor refusal is included for that host.

## Distinct review correction

The six-host driver requires an explicit expected target from the matrix and
compares it to the observed host before Git/build work. Evidence records both
values. A mismatched label is a failed identity stage, with no target cache or
archive creation; the negative trial runs with an empty PATH so accidental
progress into Git/build also fails its expected-stage assertion. Installing a
Rust target alone is not proof that a runner produced the labelled architecture.
