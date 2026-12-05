# Operator/v2 read parity — CLI #93

Development, active. Governing approved scope is Core #2066 Phase 4 and CLI #93.
Core source baseline: b637eee9491b97f968c0c1d76e572b8a783632ba (Core #2065/#1974).

## Requirements

- CLI-93-1: Add GET-only `operator logs <id>`, `forms <id> <config|setup|action|update|removal>`, `graph`, `stack-runtime [ids...]`, `health-samples <ids...>` and `inbox|queue|audit`. Every command supports deterministic `--json`. Logs have search/stream/limit/cursor; pages have bounded limit/cursor and applicable service/filter options. Stack and sample selections contain at most 25 distinct valid service IDs; health samples require at least one.
- CLI-93-2: Validate the exact operator/v2 envelope, closed route DTOs, availability tuples, IDs/timestamps/enums and paging bounds before any output. Bound raw response acquisition to 262144 bytes, reject malformed UTF-8, duplicate JSON keys, unsafe numbers, excessive depth/value count, unknown fields and mismatched service selections. Do not automatically follow cursors or initiate mutations.
- CLI-93-3: Errors never include Core bodies or transport details. Preserve existing flag/environment/config connection behavior and entrypoints; shared read-only TUI profiles belong to #95. Insecure credential transport and redirect denial stay intact.
- CLI-93-4: Remove unused v1 setup/serviceHealth/serviceDependencies methods and their orphan DTO parsers rather than expose legacy routes. Preserve all existing used reads and durable-operation methods. #92 owns wait/run lifecycle convenience; #94 owns packaging.
- CLI-93-5: Unit tests exercise valid/invalid closed DTOs, pagination/options and secret-safe bounded transport failures. Compiled command tests verify paths/options and no mutation. A separately named actual-Core test checks the exact pinned Core revision, exercises every new command with real source data, and records fixture/source proof separately from native/release qualification. Run typecheck/full existing tests and add the exact-Core acceptance lane to CI.

## Chosen shape

Use a small typed operator read module and existing CoreClient transport with an opt-in bounded read path. Commander registrations remain in the operator section. No new dependency, generic command framework, profile writer or release behavior is introduced. Forms admit current closed scalar/metadata schemas; unknown future fields fail safely rather than print raw Core objects.
