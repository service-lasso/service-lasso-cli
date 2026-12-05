# CLI95 - shared read-only TUI connection profiles

CLI95-SCHEMA: Read the existing TUI JSON contract, selected by --connections or
SERVICE_LASSO_CONNECTIONS_CONFIG, without rewriting it: defaultProfile and1..32
named profiles containing only url,tokenEnv,authMode,scopes. --profile precedes
SERVICE_LASSO_API_PROFILE and defaultProfile. No implicit shared file location.
CLI95-IDENTITY: Token values come exclusively from the selected tokenEnv (flag,
SERVICE_LASSO_API_TOKEN_ENV,profile, SERVICE_LASSO_API_TOKEN fallback). Preserve
local-admin default/header versus explicit oauth-bearer/Authorization; do not
merge legacy CLI credentials into shared profile mode. Validate all metadata
before reading credentials or network; remote HTTPS requires explicit OAuth
and service-lasso:read. Core remains authority for identity, scopes and mutation.
CLI95-ROUTING: Explicit --core-url then SERVICE_LASSO_API_URL precede profile URL.
Preserve TUI URL path prefixes, reject credentials/query/fragment and redirects.
Legacy CLI connections and environment behavior remain when shared mode absent.
Reject simultaneous explicit --connection with shared profile mode.
CLI95-PROOF: Unit/CLI request tests exercise selection, precedence, both auth
headers, remote admission, malformed/secret-bearing data, no token disclosure and
unchanged profile bytes. A real contract test has both actual clients select the
same owned Core using one file. Typecheck, full CLI tests, distinct review,
normal required checks and exact postmerge proof precede closure. No native,
release, publication or deployment claim follows.

CLI95-ARTIFACT: Integrated portable profile qualification retains its staged-to-
installed entry digest guard after #94 version stamping. Restore the staged
entry path binding only; do not remove or relax any installed-byte comparison.

CLI95-ENV-NAME: Match the TUI literal environment-name lookup, including dot
and dash names. Require a nonempty name of at most 128 UTF-8 bytes without NUL
or equals. Credentials remain nonempty environment-only strings without whitespace.
Prove a shared literal name with both actual clients against the same Core.
