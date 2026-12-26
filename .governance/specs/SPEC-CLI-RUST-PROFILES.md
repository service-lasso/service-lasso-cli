# SPEC-CLI-RUST-PROFILES — #110

Active: migrate CLI config and saved connections plus read-only shared TUI profiles.
R110-1: compatible config path/schema, config path/get/set core-url and connection list/set/use; atomic private writes preserve profiles and never save credentials.
R110-2: explicit URL > environment URL > selected CLI/environment/default connection > saved URL > loopback default. Shared profiles retain separate API environment precedence, selected/default profile and base path.
R110-3: shared bounded UTF8 duplicate-free closed JSON schema, all-profile validation, tokenEnv environment-only authentication; local-admin header vs OAuth Bearer. No token persistence, no mixed shared/local-admin credentials.
R110-4: remote shared credentials require verified HTTPS, explicit OAuth and read scope. Ordinary credentials require HTTPS or loopback. No redirect replay, proxy, insecure TLS option or credential-bearing diagnostics.
R110-5: hermetic executable positive/negative proofs, retain R109 routes/security proofs, locked format/clippy/build and Node regression checks. No live migration, publication, token issuance or server-side revocation implementation; revoked credentials fail safely on server rejection.

Backlog #110 maps to R110-1..5; supersedes #109 numeric-only explicit target boundary with compatible HTTP(S) origins. Preserve malformed-origin and unsafe-credential transport denials, while named loopback and secure remote targets are admitted.

## Isolated candidate proof

Linux locked build, unit test, Clippy `-D warnings` and format check passed.
`read_contract.py` retains six read routes/empty PATH/redirect/denial/body bounds
and updates only the superseded numeric-target restriction for #110.
`profile_contract.py` passed private config writes/preservation/precedence,
local-admin/OAuth headers/base paths, revocation/redirect, schema/duplicate/size/
UTF8 failures, remote admission denials and actual untrusted TLS-certificate denial.
Node22.23.2 with umask022 typecheck and regressions passed:97 passed,4 optional
integration skips. Remote HTTPS admission has unit proof; a trusted production
remote connection and Windows/macOS runtime are not qualified by these fixtures.
No live data migration, credentials issuance, publication or release occurred.

Proof correction: the first added named-loopback case inherited the preceding
timeout fixture mode and failed core_unreachable. Resetting the fixture mode
before that case corrects test setup; runtime source was unchanged.
