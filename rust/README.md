# Rust service-lassoctl migration (#109)

Build with `cargo build --locked --manifest-path rust/Cargo.toml`. The executable
is `rust/target/debug/service-lassoctl` (or your `CARGO_TARGET_DIR`). It has no
Node, shell or helper executable dependency. This parallel migration does not
replace existing release packaging or authorize publication.

Run `service-lassoctl --core-url http://127.0.0.1:17883 operator services --json`.
Set `SERVICE_LASSO_CORE_TOKEN` for Bearer authentication; never pass a token in
arguments. Only explicit numeric loopback HTTP origins are supported in this
stage. The six commands listed by `--help` return the existing JSON read values.
No mutation commands are implemented. Requests bypass environment proxies,
refuse redirects, time out after five seconds, and cap bodies at one MiB.
Diagnostics return exit 1, empty stdout, and a stable error code on stderr.

Proof: `python3 rust/tests/read_contract.py --bin <absolute-executable>` tests
all six paths with an isolated HTTP server and an empty child PATH. Integration
acceptance additionally runs the unchanged Core `rust/api/tests/recovery.py`
with the Rust binary's absolute path as `--cli`.
