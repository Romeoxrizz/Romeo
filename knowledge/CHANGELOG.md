# Romeo knowledge base — changelog

Versions are named `kb-YYYY-MM-DD.N` and are independent of compiler versions: a release
can ship with a KB that was not changed, and the KB can gain research for future decisions
without changing the language. Every compiler release states the KB version it was
validated with (see the root `CHANGELOG.md`).

## kb-2026-12-30.6 — 2026-12-30 (shipped with Romeo 0.5.0)

New decision; no new sources or findings.

### Added

- **K-025 (semantic compiler refactor)** — `implemented` in 0.5.0. The checker now uses
  extracted modules (`types`, `diag`, `const_eval`, `layout`, `traits`, `context`,
  `abi`, `pipeline`) with explicit contracts; diagnostics carry stable codes,
  severity, context and suggestions. Behavior, Wasm output and human messages are
  unchanged; JSON diagnostics keep old fields and add structured ones. Evidence:
  `docs/ROMEO_COMPILER_STAGES.md`, the new `src/` modules,
  `test/compiler_stages.test.js`, `test/regression.test.js`.
- Decision counts: 6 implemented, 13 future, 2 experimental, 4 rejected.

## kb-2026-12-30.5 — 2026-12-30 (shipped with Romeo 0.5.0)

New planning decision; no new sources or findings.

### Added

- **K-024 (target multi-stage compiler architecture)** — status `future`. Records the
  audit (`docs/ROMEO_AUDIT_0.5.md`) and target design
  (`docs/ROMEO_TARGET_ARCHITECTURE.md`): stages A–U with contracts, ownership/memory
  design, typed effects/capabilities, multi-level IR, CFG/verification, incremental
  query engine, optimizer plan, concurrency, security layers, AI interface and
  self-hosting plan. Nothing in the design is implemented yet. Blood's internal
  compiler directories were not fetchable this session and are treated as reported.
- Decision counts: 5 implemented, 13 future, 2 experimental, 4 rejected.

## kb-2026-12-30.4 — 2026-12-30 (shipped with Romeo 0.5.0)

New decision; no new sources or findings.

### Added

- **K-023 (traits, impl blocks, bounds, static method dispatch)** — `implemented` in
  Romeo 0.5.0. Traits declare method signatures with a `self` receiver; `impl Trait for
  Type` supplies checked methods; generic functions take bounds `T: Trait + ...`.
  Method calls are resolved at compile time and lowered to direct calls (no vtables).
  Limitations: no trait objects, generic traits/impls, default bodies or associated
  types. Evidence: `src/lexer.js`, `src/parser.js`, `src/checker.js`, `src/index.js`,
  `test/traits.test.js`, `examples/traits.romeo`, `docs/ROMEO_SPEC.md`.
- Decision counts: 5 implemented (K-001…K-004, K-023), 12 future, 2 experimental,
  4 rejected.

## kb-2026-12-30.3 — 2026-12-30 (shipped with Romeo 0.5.0)

Decision update only; no new sources or findings.

### Changed

- **K-004 (generics, monomorphised)** expanded: 0.5.0 now implements generic `struct`
  and `enum` declarations (monomorphised layouts, cached instances, 256-type cap),
  inference from constructor payloads and expected types, explicit enum type arguments
  (`Option::<i32>::None`) and generic enum patterns. Limitations updated: no trait
  constraints, function call sites infer only, nullary variants need an expected type or
  explicit arguments. Evidence adds `test/generic_types.test.js` and
  `examples/option_result.romeo`.

## kb-2026-12-30.2 — 2026-12-30 (shipped with Romeo 0.5.0)

Decision update only; no new sources or findings.

### Changed

- **K-004 (generics, monomorphised)** moved from `future` to `implemented` in compiler
  0.5.0. Scope as shipped: type parameters on `fn` declarations, inferred type arguments
  at call sites, a cloned and fully checked AST per distinct instantiation (deduplicated
  and capped at 256 instances), one Wasm function per instance. Evidence paths name the
  parser, checker, compiler entry, emitter, `test/generics.test.js`, `examples/generics.romeo`
  and the spec. Limitations now state that generic structs/enums, explicit type arguments
  and trait constraints are **not** implemented.
- Decision counts: 4 implemented (K-001…K-004), 12 future, 2 experimental, 4 rejected.

## kb-2026-12-30.1 — 2026-12-30 (shipped with Romeo 0.4.0)

First versioned, searchable knowledge base.

### Added

- `knowledge/sources.json` (`romeo-kb-sources@1`): 18 records covering the official
  documentation sites and source repositories for Python/CPython, Rust, Go, Zig, Julia,
  Swift, LLVM, MLIR (a subproject of `llvm/llvm-project`), Tree-sitter, WebAssembly, Clang
  (a subproject of `llvm/llvm-project`) and Blood. Each record stores URL, repository,
  branch, license with evidence, retrieval/verification metadata, focus topics, findings
  for the 12 research topics, Romeo takeaways and caveats. All 12 topics
  (grammar, types, compiler, runtime, memory, concurrency, stdlib, performance, security,
  ecosystem, tooling, interop) are covered by at least one finding.
- `knowledge/decisions.json` (`romeo-kb-decisions@1`): 22 records, K-001 to K-022.
  - Implemented in 0.4.0: **K-001** byte-based strings (`s[i]`, ordering, helpers),
    **K-002** `for x in array`, **K-003** this knowledge base and its validation tooling.
  - Future (13): K-004 generics, K-005 memory reclamation, K-010 structural equality and
    printing, K-011 richer pattern matching, K-014 typed IR and optimisation pipeline,
    K-015 incremental parsing and editor tooling, K-016 structured concurrency,
    K-017 growable collections, K-018 package manager and registry, K-019 Wasm GC /
    component model / WASI, K-020 translation frontends, K-021 verification and fuzzing,
    K-022 developer tooling (formatter, linter, REPL, debugger, profiler, test runner,
    docs, LSP).
  - Experimental (2): K-012 compile-time metaprogramming, K-013 multiple dispatch.
  - Rejected (4): K-006 exceptions, K-007 bare null, K-008 truthiness, K-009 implicit
    numeric coercion.
- `tools/kb.mjs`: dependency-free CLI (`validate`, `search <query>`, `list`, `show <id>`,
  `--json`), also importable for tests (`loadKb`, `validateKb`, `searchKb`,
  `findRecord`, `formatRecord`, `formatSearchResults`). Added as the `kb` npm script.
- `test/knowledge.test.js`: validation, search, show and CLI tests.

### Verified on 2026-12-30

- All 12 documentation URLs returned HTTP 200.
- GitHub REST API metadata (license, default branch) for `python/cpython`, `rust-lang/rust`,
  `golang/go`, `ziglang/zig`, `JuliaLang/julia`, `swiftlang/swift`, `llvm/llvm-project`,
  `tree-sitter/tree-sitter`, `WebAssembly/spec`, `anomalyco/blood`.
- License files fetched where the API reported NOASSERTION or a per-directory license:
  CPython (`LICENSE`, PSF license history), LLVM (`LICENSE.TXT`, Apache-2.0 WITH
  LLVM-exception), WebAssembly spec (`LICENSE`, per-directory W3C/Apache-2.0), Swift
  (`LICENSE.txt`, Apache 2.0 with Runtime Library Exception), Python docs copyright page,
  Go, Julia, Zig and Rust license files.
- `mlir-org/mlir` does not exist; MLIR is documented as a subproject of
  `llvm/llvm-project`. `ziglang/zig` reports "Moved to Codeberg" in its repository
  description; its GitHub metadata still resolves (MIT, branch `master`).
- Blood's README was read from the local workspace checkout; its benchmark claim
  (25-27% smaller Wasm than Rust after gzip) is recorded as an unverified project claim.

### Not verified

- Not every sentence of every documentation page was re-read on the retrieval date; the
  findings are engineering summaries written from knowledge of these projects and marked
  with the verification scope above. Re-verify specifics before relying on them for a new
  decision.
