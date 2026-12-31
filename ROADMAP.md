# Romeo roadmap

Romeo 0.1 was a complete small language: lexer, parser, type + effect checker,
hand-written Wasm backend, CLI, playground, 77 tests. **0.2** added constants, fixed
arrays, `for`, casts and compound assignment (146 tests). **0.3** added structs, enums
with payloads, and `match` with exhaustiveness (182 tests, 11 examples). **0.4** adds
byte-based strings, `for x in array`, and a versioned searchable research knowledge
base (269 tests, 12 examples, KB `kb-2026-12-30.1`). **0.5** completes generic functions
(monomorphised), adds "did you mean" suggestions and `--json` CLI diagnostics
(0.5 also adds generic structs/enums, expected-type inference and explicit enum type
arguments, traits/impl blocks and bounds; 321 tests, 15 examples, KB
`kb-2026-12-30.4`). Each increment moves the prototype
toward a general-purpose language while keeping the identity: dependency-free
JavaScript compiler, tiny Wasm output, Node/Bun/browser parity, `needs { ... }` effects,
zero-config use.

Guiding rule for every item: a feature earns its place only if it is *simple to
explain*, *checkable at compile time*, and *cheap at runtime* (or provably worth the
cost). Every item below ships only with implementation + tests + docs + a measured
result — nothing is checked off because it was written down.

## Status at a glance

| Phase | Theme | Status |
| --- | --- | --- |
| 0 | Audit, research, architecture, security docs | **done** (0.2 cycle) |
| 1 | 0.2 — constants, arrays, `for`, `break`/`continue`, casts, compound assignment | **done** (0.2.0) |
| 2a | 0.3 — structs, enums with payloads, `match`, exhaustiveness | **done** (0.3.0) |
| 2b | 0.4 — byte strings, `for x in array`, searchable knowledge base | **done** (0.4.0) |
| 2c-i | 0.5 — generic functions and generic data types, suggestions, `--json` diagnostics | **done** (0.5.0) |
| 2c-ii | 0.5 — traits, impl blocks, bounds, static method dispatch (K-023) | **done** (0.5.0) |
| 2c-iii | next — richer strings/stdlib, dynamic lists, trait objects/generic impls | next |
| 3 | memory reclamation, checked arithmetic, `Result`/`Option`, tail calls | planned (provisional 0.6/0.7) |
| 4 | tooling, CI, fuzzing, benchmarks, modules/packages | planned |
| 5 | 1.0 — WASI/native target, stable spec, ecosystem | long-term |

Version numbers below 0.4 are history. Planned phase labels (0.5, 0.6, …) are
provisional: each release is cut only when an increment is implemented, tested,
documented, and measured. The maintained decision record is
[`knowledge/decisions.json`](knowledge/decisions.json) (`K-001`…`K-022`); this roadmap
describes intent and order, the KB records the reasoning, sources, and status of each
decision.

---

## Phase 0 — Research and design baseline (done)

Deliverables are in `docs/`:

- `ROMEO_LANGUAGE_RESEARCH.md` — Phase 0 survey of ~24 languages with an
  adopt/improve/redesign/avoid matrix and research questions R1–R8. It is kept as the
  historical narrative; the maintained, validated source of truth is now
  [`knowledge/`](knowledge/README.md) (sources, decisions, KB versions, `tools/kb.mjs`).
- `ROMEO_ARCHITECTURE.md` — audit of the 0.1 baseline (what works, weaknesses, risks),
  the 0.2 design (types, arrays, consts, control flow, casts, ABI) plus the 0.3
  struct/enum/match design and layouts, the 0.4 string/iteration design, ABI layout,
  design decisions D1–D17, and the correctness process.
- `ROMEO_SECURITY.md` — trust model, compile-time guarantees, runtime checks, explicit
  non-guarantees, and the invariants enforced by tests.
- `ROMEO_SPEC.md` — now documents the implemented 0.4 language (grammar, types,
  semantics, diagnostics, limits), including byte strings and array iteration.
- `ROMEO_COMPILER_DESIGN.md` — pipeline, AST shapes, checker passes, emitter
  mechanics, feature recipe, current design debt.
- `ROMEO_MEMORY_MODEL.md` — layout, allocator, bounds checks, aliasing, guarantees,
  non-guarantees, and the options for reclamation.
- `ROMEO_BENCHMARKS.md` — what was measured for 0.2, 0.3 and 0.4 (module sizes, warm
  compile times, test counts, KB validation/search timings, environment), what is
  explicitly not measured, and the protocol for the future benchmark suite.
- `ROMEO_CONTRIBUTING.md` — setup, quality gates, style, feature checklist,
  playground verification, where to start.

## Phase 1 — 0.2: a language you can build real programs in (done, 0.2.0)

Delivered and tested (146 tests, 10 examples, playground verified in Chromium):

- **Top-level `const`** with source-order constant folding (i32 wrap, f64 IEEE, string
  concat, `len(str)`, casts), exact type annotations, use as array lengths / repeat
  counts / `for` bounds, and compile-time errors for div/mod by zero and
  `INT_MIN / -1`.
- **Fixed-size arrays `[T; N]`**: literals, `[value; N]` repetition (value evaluated
  once), nested arrays, `len(a)` as a compile-time constant, bounds-checked `a[i]` and
  `a[i] = v`, reference semantics, compile-time rejection of oversized arrays and empty
  literals, no `==`/`print`/`to_str` on arrays yet (clear errors).
- **`for i in a..b` / `a..=b`**, **`break`**, **`continue`** as native AST + codegen
  loop context (bounds evaluated once, loop variable scoped, correct innermost-loop
  targets, checker rejects `break`/`continue` outside loops).
- **Explicit casts `e as T`**: `i32 → f64`, saturating `f64 → i32` (`i32.trunc_sat_f64_s`),
  scalar identity casts; all other pairs are compile errors.
- **Compound assignment** `+= -= *= /= %=` for variables (`+=` on `str` concatenates);
  compound assignment to an array element rejected with a hint.
- **Negative `INT_MIN` literal** `-2147483648`.
- **Runtime** host import `env.out_of_bounds(index, len)` with a clean error message
  kept alongside prior output; CLI exit 1; playground shows it.
- **Docs & examples:** `ROMEO_SPEC.md`, `ROMEO_SECURITY.md`, `ROMEO_ARCHITECTURE.md`,
  `ROMEO_LANGUAGE_RESEARCH.md`, `CHANGELOG.md`, two new examples (`arrays`, `squares`),
  playground sample picker updated.

Deliberately **not** in 0.2 (the original wishlist was cut to one shippable
increment): structs, enums/`match`, slices, dynamic lists, string indexing/slicing,
stdlib, "did you mean" suggestions, generic error recovery. They are scheduled below.

## Phase 2a — 0.3: structs, enums with payloads, `match` (done, 0.3.0)

Delivered and tested (182 tests, 11 examples, playground sample list updated):

- **Structs** — named product types with declaration-order, aligned heap layout;
  literals with any field order and exact field/type checking; field read/write and
  nested fields; reference semantics (heap pointers); forward and recursive type refs.
- **Enums with payloads** — unit and payload variants, `::` constructors, tag + payload
  layout sized to the largest variant; storage in locals/arrays/struct fields/params/
  returns; clear constructor/type errors.
- **`match`** — expression and statement; scrutinee evaluated once; arms in source
  order; literal, binding, wildcard, bool, and (nested) enum patterns; bindings scoped
  to the arm; block arms; void and value result typing; syntactic exhaustiveness for
  enums/bools with missing variants/values listed, wildcard required otherwise.
- **Docs & examples:** `examples/shapes.romeo` (verified output), 35 new tests in
  `test/structs.test.js`, spec layouts/grammar/limits/diagnostics, README "New in 0.3",
  CHANGELOG, and the architecture/compiler/memory/security/benchmark/contributing docs.
- No new host imports; the Wasm ABI is unchanged from 0.2.

Deliberately **not** in 0.3 (next increment): generics, methods/traits, struct patterns,
`match` alternatives `|` and guards, unreachable-arm analysis, struct/enum equality and
printing, `const` of struct/enum type, copy semantics, plus everything below.

## Phase 2b — 0.4: byte strings, `for x in array`, knowledge base (done, 0.4.0)

Delivered and tested (269 tests, 12 examples, KB `kb-2026-12-30.1`; playground sample
list now 12 + custom):

- **Byte-based strings** (K-001) — `s[i]` yields byte `0..255` as `i32` with one
  unsigned bounds check; `< <= > >=` compare strings by unsigned byte order both at
  runtime (`str_cmp`) and in `const` folding; index assignment is rejected
  (`strings are immutable`); pure builtins `contains`, `starts_with`, `ends_with`,
  `index_of`, `slice` (half-open bytes, new string, host error
  `slice out of bounds: start S, end E, length L`, invalid UTF-8 preserved as bytes).
  Six host imports appended at ABI indices 8–13; earlier indices unchanged.
- **`for x in array`** (K-002) — iterable evaluated once, compile-time length so no
  per-element bounds check, fresh mutable element local per iteration (pointer copy for
  reference values, no write-back through `x`), scoped loop variable, body must be
  void, non-array iterables rejected, `break`/`continue`/`return` work. Higher-order
  iterators, string iteration and dynamic lists remain future work.
- **Versioned, searchable knowledge base** (K-003) — `knowledge/sources.json` (18
  official documentation/repository sources covering all 12 research topics, with
  repo/branch, license and evidence, verification metadata, findings, takeaways and
  caveats), `knowledge/decisions.json` (K-001…K-022: 3 implemented, 13 future,
  2 experimental, 4 rejected), `knowledge/CHANGELOG.md`, `knowledge/README.md`,
  `tools/kb.mjs` (`validate`, `search`, `list`, `show`, `--json`), and 32 tests in
  `test/knowledge.test.js`. Implemented decisions must name `implementedIn` and existing
  evidence paths; unimplemented decisions must not. The compiler never imports the KB.
- **Docs & examples:** `examples/text.romeo` with verified golden output; README "New in
  0.4", spec §5.2/§6.6/§7/§8, 54 new tests in `test/strings_iter.test.js`, and updated
  architecture/compiler/memory/security/benchmarks/contributing docs.
- **Research recorded, not implemented:** generics (K-004), memory reclamation (K-005),
  aggregate equality/printing (K-010), richer patterns (K-011), comptime/macros (K-012,
  experimental), multiple dispatch (K-013, experimental), typed IR/optimizer (K-014),
  incremental parsing/LSP (K-015), structured concurrency (K-016), growable collections
  (K-017), package manager/registry (K-018), Wasm GC/component model/WASI (K-019),
  translation frontends (K-020), verification/fuzzing (K-021), developer tooling
  (K-022). Rejected with reasons: exceptions (K-006), bare null (K-007), truthiness
  (K-008), implicit numeric coercion (K-009).

Deliberately **not** in 0.4: Unicode character/grapheme helpers, string builders,
`for c in str`, generics, methods/traits, dynamic lists, stdlib modules, and everything
listed below.

## Phase 2c — 0.5 (done, in part): generic functions, suggestions, JSON diagnostics

Delivered in 0.5.0 (321 tests, 15 examples, KB `kb-2026-12-30.4`):

- **Generic functions** (monomorphised; K-004): `fn name<T, ...>`, type arguments
  inferred at call sites, a fully checked clone per distinct instantiation, recursive
  generics, effects checked per instance, 256-instance limit, diagnostics for unused /
  duplicate / shadowing type parameters and bad call sites.
- **Generic structs and enums** (`struct Box<T>`, `enum Option<T>`, `enum Result<T, E>`,
  recursive `List<T>`/`Tree<T>`): monomorphised layouts cached per type-argument
  combination, inference from constructor payloads and expected types, explicit enum
  type arguments (`Option::<i32>::None`), generic enum patterns with exhaustiveness,
  and diagnostics. Not yet: trait constraints, associated types, explicit type
  arguments at function call sites.
- **"Did you mean ...?" suggestions** for unknown variables, functions, types and
  struct fields.
- **`--json` CLI output** for `check`, `build`, `run`, `version`: structured errors with
  `line`/`col`/`message`, build size, captured run output and error kind.
- **Testing fix**: `npm test` uses `node --test test/*.test.js`.

Added later in 0.5.0 (same version number, K-023): **traits, impl blocks, generic
bounds and static method dispatch** — `trait` declarations with `self` receivers,
`impl Trait for Type` checked against the signature, `fn f<T: A + B>` bounds checked at
call sites, method calls lowered to direct calls (no vtables), clear diagnostics for
missing/extra/mismatched/ambiguous methods and unmet bounds. Limits: no trait objects,
generic traits/impls, default bodies, associated types or explicit call-site type
arguments. Tests: `test/traits.test.js` (16), example `examples/traits.romeo`.

Remaining for 2c-iii (next):

- **Built-in capabilities** (`Eq`, `Ord`, `Hash`, `Display`) declared as ordinary
  traits in programs until a stdlib module exists — enough for sorting generic data and
  generic helpers. Explicit type arguments at function call sites, trait objects and
  associated types are follow-ups.
- **String helpers next**: `split`, `trim`, `replace`, `parse`, formatting, search from
  an offset, and a documented UTF-8/code-point API plus tests that state its rule.
  Mutable string builders / growable strings belong with K-017 once memory is decided.
- **A real stdlib module**: `Math` (integer `pow`, `abs`, `min`, `max`, `sqrt`, …),
  `Str`, `Fmt` (deterministic float formatting — stop delegating to JavaScript's
  `String(n)`; this also fixes `to_str` for floats). Needs modules/imports first.
- **Dynamic lists** (a `Vec`-style type with length/capacity over `__alloc`; K-017)
  once the memory story below is decided; array `==` element-wise; iteration over lists.
- **Aggregate equality/printing** (K-010) and a richer `match` (K-011: struct patterns,
  `|` alternatives, guards, reachability). These need generics for generic helpers or a
  deliberate per-type plan.
- **Better diagnostics**: basic "did you mean `count`?" suggestions shipped in 0.5 for
  variables, functions, types and fields; still open: error codes, multi-error recovery
  and machine-readable suggestions as a separate field.

## Phase 3 — provisional 0.5/0.6: memory and safety story

- **Memory reclamation** (K-005). Today the bump allocator never frees, and 0.4's
  `slice` allocates like concat and array construction. Options, in order of
  preference: (a) region/arena inference for strings and arrays scoped to a function,
  (b) a tiny mark-sweep GC behind the same allocator interface, (c) reference counting
  with cycle-free-by-construction rules. Pick one, document what "safe" means for it,
  and keep the no-reclamation path as a build mode if cheap.
- **Bounds-check elimination** where the checker proves the index in range; measure
  the difference instead of assuming it.
- **`Option`/`Result` instead of traps** for recoverable failures (parse, checked
  division, allocation), with `?` propagation and a `panic` for genuine bugs. Integer
  divide-by-zero trapping stays the default (as in Rust/Go), with a checked alternative.
  Exceptions were researched and rejected (K-006); null and truthiness were rejected
  (K-007, K-008).
- **Explicit overflow choice**: keep wrapping as the documented default, add a
  `checked_*` family; never leave overflow undefined.
- **Tail calls**: either guaranteed by the language (and tested on real recursion
  depth) or an explicit, documented limit with a fixed stack budget.
- **Closures / first-class functions** only if non-escaping by default (function
  pointers are easy; capturing lambdas need this memory story first).
- **Structured concurrency** (K-016, future): task groups/async scoped to a block and
  mediated by explicit effects (`Async`, cancellation) — only after the memory and
  effect stories are settled. No threads or async runtime exist today.

## Phase 4 — provisional 0.6+: tooling, confidence, modules

- **Modules and imports**: one file = one module, no cyclic imports without explicit
  re-exports; namespacing so `add` can exist in two modules.
- **User-defined effects**: `needs { Fs, Net }` with capability values passed in;
  `main` gets `Stdio` only by default. Turns effects from a gate into a design tool.
- **CLI growth** (the mission's long-term command list): `romeo new`, `test`, `fmt`,
  `lint`, `bench`, `doc`, `add`, `update`, `clean`, `debug`, `repl`, `audit`. Today only
  `run`, `build`, `check`, `version` exist; each new command ships with behavior, tests,
  and README documentation — no stubs.
- **Tooling**: source maps from Wasm to `.romeo`; a canonical formatter; a linter
  (unused lets, effect-free helpers declared `needs`, shadowing); LSP for editors;
  REPL (compile-and-run each input as a fresh snippet).
- **Package manager**: `romeo.toml`, content-addressed lockfile, git URLs or a tiny
  registry; dependencies compile from source with the same compiler, no binary packages.
- **CI configuration**: run `npm test` on Node and Bun, check every example builds and
  runs with golden outputs, validate playground in a headless browser, and run
  `romeo check` on the examples.
- **Fuzzing and differential testing**: property tests for lexer/parser and runtime
  string helpers; a small AST/reference interpreter to cross-check Wasm codegen;
  sanitizer-equivalent Wasm checks (`WebAssembly.validate`, imports audit).
- **Benchmarks** (`ROMEO_BENCHMARKS.md` + `romeo bench`): compare Romeo, C
  (`clang -O2`), Rust, Go, and Python on the same tasks, with honest, dated,
  reproducible numbers. Expectation to test: close to native for tight numeric loops
  once bounds checks are eliminated; startup dominated by instantiation for tiny
  programs; far faster than CPython on loops, slower on library-heavy work until the
  stdlib exists.
- **IR + optimisation** (K-014): introduce a typed IR (possibly MLIR-inspired
  progressive lowering, but owned by Romeo) together with the first optimizer (constant
  folding across statements, dead code, bounds-check elision), and an incremental cache
  keyed by content hashes per function. The 0.4 compiler is still direct AST → Wasm.
- **Editor tooling / incremental parsing** (K-015) and the broader developer tooling
  list (K-022). `tools/kb.mjs` is a knowledge-base tool only; it is not a language
  tool and does not change the CLI surface.
- **Translation frontends** (K-020, future research): source-language parsers (possibly
  Tree-sitter-assisted, or own parsers) lowering into a shared Romeo IR, with
  equivalence tests per translated construct. Nothing of this exists yet; do not claim
  any translation works until those tests exist.

## Phase 5 — 1.0: what "done" could mean

- Memory-safe, type-safe, effect-checked, bounds-checked, with `Option`/`Result` for
  recoverable errors and traps only for bugs.
- A stdlib sufficient for real CLI tools (strings, collections, files, JSON, TCP) and a
  package manager with a few dozen packages.
- Stable Wasm output conforming to the Wasm spec tests, runnable in Node, Bun, Deno and
  browsers; WASI (and a native backend behind an optional LLVM path if the zero-dep
  identity allows it) for CLI tools. Wasm GC / component model / WASI are tracked as
  K-019; a native x86-64/ARM64/RISC-V backend, GPU target and cross-platform runtime
  are long-term research, not scheduled releases.
- A written specification of the language kept current with the compiler
  (`docs/ROMEO_SPEC.md`), plus the honest list of non-guarantees in the README.
- A mechanised proof of the type system would be a research project, not a milestone.
- **Long-term research themes (not implemented, no dates):** a unified
  multi-paradigm core with typed IR and optimizations; translation frontends with
  equivalence tests (K-020); security/verification work — fuzzing, differential and
  property tests, reproducible builds, safe FFI (K-021); a first-class ecosystem
  (stdlib, package registry, formatter, linter, debugger, profiler, test runner, doc
  generator, LSP, editors) (K-018, K-022); spec governance and compatibility policy;
  public cross-language benchmarks; and an AI-first interface/searchable knowledge base
  that helps contributors find decisions without one giant prompt. `tools/kb.mjs` is the
  first, modest step toward that last theme; there is no AI assistant or code
  generation feature in Romeo.

## Quality gates (every item)

1. Implementation in `src/` with no new dependencies and browser parity preserved.
2. Tests in `test/*.test.js` (currently `test/romeo.test.js`, `test/structs.test.js`,
   `test/strings_iter.test.js`, `test/knowledge.test.js`) covering positive, negative,
   boundary, and differential cases; existing tests keep passing or are updated only
   when an asserted behavior intentionally changes (noted in `CHANGELOG.md`).
3. Docs updated: `docs/ROMEO_SPEC.md` for language surface, README for users,
   `CHANGELOG.md` for history, design docs for rationale.
4. Research recorded: sources with license evidence and decisions with status/origin/
   limitations/design/evidence live in `knowledge/`; bump the KB version and run
   `node tools/kb.mjs validate`. When a feature ships, flip its decision to
   `implemented` with `implementedIn` and real evidence paths. The KB is never imported
   by the runtime compiler.
5. Measured: module sizes, test counts, playground verification via headless Chromium;
   benchmark claims only with reproducible scripts and dated numbers.
6. Honest limits: anything not implemented stays listed as not implemented; a
   `future`/`experimental` decision is never described as working, and a target or
   translation is not claimed until tested.

## Non-goals

- **"Bug-free programs."** Impossible in general (Rice's theorem, the halting problem).
  The realistic promise is: *fewer bug classes by construction*, plus good diagnostics.
- **"Faster than everything at everything."** Different workloads have different
  bottlenecks. Small modules + zero-cost abstractions is the target; benchmark claims
  will be measured, dated, and reproducible.
- **"A language that does literally anything."** Generality comes from libraries and
  from running on a real target (Wasm, browsers, WASI), not from syntax.
- **Borrowing a heavy GC'd runtime by default.** If a feature needs a heavy runtime, it
  must justify it against the "small and fast" identity.
