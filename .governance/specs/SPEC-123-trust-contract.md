# SPEC-123 — Core trust contract parity

Active Development; issue #123. Reference Core develop f1cd0d49, `rust/api/src/trust.rs`.

- R123-1: Both CLI implementations send `allowInsecureExecution` and/or
  `allowInsecureUpdates` with a bounded, mandatory reason to the Core insecure
  endpoint. Omit unrequested flags; retain explicit confirmation and defaults.
- R123-2: Trust reads, approve, revoke and insecure mutations use Core v1 paths,
  request names and response envelopes. Preserve safe error handling and abort
  lifecycle operations when approval is rejected.
- R123-3: Focused hermetic tests exercise positive and negative requests and
  realistic Core certificate, service and mutation responses for both clients.
  Mocks reject unsupported fields. This does not claim live runtime integration.
