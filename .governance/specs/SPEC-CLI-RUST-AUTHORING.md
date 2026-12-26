# Rust authoring and static completion (#113)

## Scope and authority

Port existing Node service template/init and static completion behavior to the
parallel Rust executable. Preserve the empty production template admission
catalog and blocked default creation. No acquisition, network access, publication,
new production admission or Node distribution change is authorized.

## Requirements

- R113-1: `service template` and `service init <id> --dry-run` expose the exact
  development contract gate, absolute lexical destination and no-write preview.
  Validate lowercase 2–64 character service IDs. `--name` remains presentation
  input and does not rewrite canonical admitted bytes.
- R113-2: local template roots require closed duplicate-free metadata, immutable
  tag/commit/version identity, archive and contract SHA-256, source-owned catalog
  admission, complete inventory/modes and held archive/payload equality. A local
  tuple or environment variable cannot authorize itself. The ordinary catalog
  remains empty. Controlled test admissions are compile-time fixture authority.
- R113-3: admitted creation uses exclusive absent-destination creation and
  exclusive files, rejects collisions, links/redirects and unsafe inventory paths,
  preserves outside bytes and never executes an ambient helper override. Dry-run
  checks admission and lists inventory without destination writes. Preserve closed
  writer error codes and canonical relative layout. Do not claim resistance to
  concurrent hostile ancestor replacement beyond proved platform semantics.
- R113-4: deterministic bash, zsh and PowerShell static completion covers the
  declared command/option tree, inherited options and value positions. No Core,
  config, credentials, dynamic service IDs or filesystem enumeration is consulted.
  Stop after `--`; retain literal prefix behavior and safe zsh bootstrap.
- R113-5: prove actual Rust/Node positive and negative command parity, controlled
  admitted creation and collision/link refusal, helper non-execution, archive and
  metadata rejection, and actual available shell helper behavior. Locked Rust
  build/test/all-target Clippy/fmt and Node22 checks remain required.

## Dependencies and proof classification

#112 owns its reviewed Rust main/transport contract. Independent authoring
module/spec/fixtures were staged and reviewed first. Isolated entrypoint wiring
may build against the exact reviewed #112 candidate while hosted checks queue;
#113 PR qualification must refresh from its protected develop landing first. Controlled fixture proof
is not accepted production template identity, release or platform qualification.

## Decision

Use Rust-native filesystem/materialization and static completion generation.
Keep SHA-256 as established checksum verification only; no new trust semantics.
Preserve the actual current Node source contract, including its empty admission
catalog, rather than reviving obsolete package gate/helper machinery recorded in
historical foundation prose.

## Intermediate isolated proof

The ordinary production catalog remains empty. A separate controlled example
embeds one fixed source-owned test admission and exercises the same loader/writer;
caller files or environment cannot change that admission. Twelve actual paired
Node/Rust cases cover canonical bytes/layout, dry-run, collision/direct-destination
redirects, mode/payload/metadata/archive tampering and self-admission refusal.
Rust additionally rejects observable symlink ancestors before project writes;
this preflight strengthens the existing Node writer and is not a concurrent
ancestor replacement guarantee. Available bash, zsh and PowerShell helper trials
all pass. Static completion snapshots are checked against the declared Node tree.

## Entrypoint review correction

Distinct review found Node accepts the end-of-options sentinel in local commands.
The Rust local adapter now stops global option interpretation after that sentinel,
preserves later literals, permits local options before the service ID and keeps
Commander-compatible repeated local options. Separate local values stay literal;
parent global options retain Node's extraction precedence. Forty-six paired
ordinary command cases pass, including 15 sentinel/literal/refusal additions.
An intermediate expanded fixture incorrectly expected a parent-global flag to
serve as a local value; actual Node refused it, and it is retained as a negative
case rather than a parity claim. Production template admission is still empty.

Inline parent flags (`--core-url=value` and the other existing connection flags)
retain the same extraction precedence as separated parent flags. This is needed
for local authoring parity when a value-looking parent flag follows a local
option. Parent selection still does not resolve a target for local commands.
