# Changelog

All notable changes to Romeo. Versions follow the language/compiler version reported by
`romeo version` and `package.json`.

## Unreleased

### Added

- Conservative per-iteration heap regions in the Wasm and native C emitters for
  counted `for` and `while` loops whose bodies contain only local declarations and
  pure expressions. Calls, heap writes, control-flow exits, and nested loops disable
  the optimization. Cross-backend tests verify bounded temporary allocation and
  validity of returned strings.

## 0.5.0 — 2026-12-30

Generic functions, better error suggestions and machine-readable diagnostics.

### Added

- **Generic functions (monomorphised, K-004)** — `fn name<T, U>(...)`.
  - Type parameters may appear in parameter types, return types and array element
    types (`[T; 3]`, nested arrays). `main` cannot be generic, duplicate type
    parameters are rejected, a type parameter may not shadow a struct/enum name, and
    every type parameter must appear in at least one parameter type.
  - Type arguments are inferred at each call site; there is no explicit `f<i32>(x)`
    syntax. Two arguments of the same parameter type must agree
    (`argument 2 of 'f' must be i32, found str`).
  - Each distinct type-argument combination is cloned, substituted, type-checked and
    effect-checked as its own function instance (internally `name<i32>`), deduplicated,
    capped at 256 instances per program, and emitted as one Wasm function with no
    runtime type information. Recursive generics, generic-calls-generic and effects
    declared on the template (checked per instance) work.
  - Errors inside a template body name the template (`fn 'f' …`), not the instance.
  - Generic templates are not exported; their concrete instances are.
  - Not implemented: type parameters on `struct`/`enum`, trait/interface constraints,
    associated types, explicit type arguments at call sites.
- **"Did you mean …?" diagnostics** — unknown variables, functions, types and struct
  fields (read and literal) append `; did you mean 'name'?` when a declared name is
  within edit distance 2. Never a silent fix: the error still fails compilation.
- **Machine-readable CLI output** — `romeo check|build|run|version --json` prints one
  JSON object on stdout: compile error `{ ok:false, command, file, errors:[{line, col,
  message}] }` (exit 1); `{ ok:true, ... }` on success; `build` adds `out` and `bytes`;
  `run` captures program lines in `output` and, on a runtime failure, adds `error:
  { kind, message }` (exit 1). Plain (non-JSON) behaviour is unchanged.
- **`examples/generics.romeo`** — generic `max`, `min`, `first`, `id` and `show` over
  `i32`, `f64`, `str`, arrays and a struct; golden output checked by hand.
- **`test/generics.test.js`** — 22 tests for generics, suggestions and `--json`.

### Changed

- **Version 0.5.0** in `src/index.js` and `package.json`.
- **`npm test` / `npm run check`** now run `node --test test/*.test.js`; the old
  `node --test test/` form fails on current Node (treats `test/` as a module path).
- **Knowledge base `kb-2026-12-30.2`** — K-004 (generics) moved to `implemented` in
  0.5.0 with evidence paths and honest limitations; counts 4 implemented / 12 future /
  2 experimental / 4 rejected. `knowledge.test.js` expectations updated accordingly.
- **Examples count 12 → 13** in `test/romeo.test.js` and docs.
- **Docs** — spec §4.5 (generic functions), §8.1, §9 (`--json` + suggestions), §10
  version history; README "New in 0.5"; ROADMAP status; this changelog.

### Added later in 0.5.0 (same version number): generic data types

- **Generic `struct` and `enum` declarations (K-004 completed):** `struct Box<T>`,
  `enum Option<T> { None, Some(T) }`, `enum Result<T, E>`, recursive types such as
  `enum List<T> { Nil, Cons(T, List<T>) }`, nested generic arguments `Box<Option<i32>>`,
  arrays of generic types `[Option<i32>; 2]`. Layout per concrete instantiation, cached,
  capped at 256 type instances per program; recursive instantiations resolve to the same
  shell.
- **Type-argument inference for data constructors:** struct literals infer from field
  values; enum constructors infer from the payload and then from an expected type (`let`
  annotations, assignments, `return`/function tails, struct fields, array elements from
  the annotation or first element, `if`/`match` branches, and generic function call
  results). Nullary/partially covered variants also accept explicit type arguments:
  `Option::<i32>::None`, `Result::<i32, str>::Err(...)`.
- **Generic enum patterns** use the concrete matched type (`Option::Some(v)`), with
  exhaustiveness (`match on Option<i32> is not exhaustive; missing: None`) and clear
  pattern/type-mismatch errors.
- **Diagnostics** for generic type declarations: duplicate/ shadowing/unused type
  parameters, wrong type-argument count, type arguments on non-generic types, inference
  conflicts, and the `cannot infer type parameter ...` hint for nullary constructors.
- **Wasm emitter fix:** the string-literal walker now skips type objects and handles
  cycles (recursive generic type shells previously overflowed the stack).
- **New example** `examples/option_result.romeo` (Option, Result, Box, List) and its
  playground entry; `test/generic_types.test.js` with 14 tests; example count 13 → 14.
- **Docs/KB:** spec §4.5–§4.6, §8.1, §10; README; architecture note; roadmap;
  implementation checklist; knowledge base `kb-2026-12-30.3` updates K-004 to cover
  generic data types with evidence and remaining limits.

### Added later in 0.5.0 (same version number): traits, bounds and methods

- **Traits and impl blocks (K-023):** `trait Name { fn m(self, ...) -> T }` declares
  method signatures; `impl Name for Type { fn m(self, ...) -> T { ... } }` implements
  them for a primitive, struct, enum or concrete generic instance. Impl methods are
  checked against the trait signature (arity, parameter types, return type), may
  declare `needs`, and missing/extra/duplicate methods are errors.
- **Method calls** `recv.m(args)` are resolved at compile time to one impl and lowered
  to a direct call of an internal function `$Trait$Type$m` with the receiver first.
  No vtables or runtime lookups. Unknown methods suggest the closest method available
  for that type; two traits defining the same method on one type is an ambiguity error.
- **Generic bounds:** `fn f<T: A + B>(x: T)` requires every inferred concrete type
  argument to implement each listed trait (`type 'X' does not implement trait 'A'
  (required by type parameter 'T' of 'f')`). Unknown and duplicate bounds are errors.
- **New keywords:** `trait`, `impl` (no longer valid identifiers). The top-level parse
  error now lists them.
- **New example** `examples/traits.romeo`; `test/traits.test.js` with 16 tests;
  example count 14 → 15.
- **Docs/KB:** spec §4.7, grammar, §8.1, §9, §10; README "New in 0.5"; roadmap;
  implementation checklist; knowledge base `kb-2026-12-30.4` adds K-023 (`implemented`,
  evidence paths) and updates counts to 5 implemented / 12 future / 2 experimental /
  4 rejected; `test/knowledge.test.js` expectations updated.

### Added later in 0.5.0 (same version number): audit and target architecture design

- **`docs/ROMEO_AUDIT_0.5.md`** — baseline audit: version/git state, 321-test
  baseline, current pipeline, type-system and memory facts, backend/runtime limits,
  and an honest list of known gaps.
- **`docs/ROMEO_TARGET_ARCHITECTURE.md`** — design only: stages A–U with input/output
  contracts and invariants, dependency graph, ownership/memory model, typed effects
  and capabilities, multi-level IR, CFG/verification, incremental query engine,
  optimizer plan, structured concurrency, security layers, AI interface, self-hosting
  plan and dependency-ordered work plan. Nothing in it is implemented yet.
- **KB `kb-2026-12-30.5`** adds K-024 (target compiler architecture, `future`); counts
  5 implemented / 13 future / 2 experimental / 4 rejected. Blood's internal compiler
  directories could not be fetched this session and are not claimed as verified.

### Added later in 0.5.0 (same version number): semantic compiler refactor (K-025)

- **Extracted modules:** `src/types.js` (type helpers, suggestions, byte compare,
  casts), `src/diag.js` (diagnostic codes and classification), `src/const_eval.js`,
  `src/layout.js`, `src/traits.js` (impl lookup/mangling), `src/context.js` (explicit
  compiler context), `src/abi.js` (host import indices), `src/constants.js`,
  `src/pipeline.js` (stages, compile, compileWithReport). `src/wasm.js` no longer
  imports the checker.
- **Compiler context:** `createCompilerContext()` owns type, symbol, trait and effect
  environments, diagnostics, target config and generic instantiation counters.
  `check(program, { context })` uses it; two contexts share nothing.
- **Structured diagnostics:** every `RomeoError` has `code`, `severity`, `message`,
  `line`/`col`, `context` (with `stage`) and `suggestion`. Human output is unchanged
  (`line:col: message`). `--json` errors keep `line`/`col`/`message` and add the new
  fields.
- **Pipeline guards:** `emitStage` rejects unresolved parameter types before codegen
  and validates emitted Wasm when `WebAssembly.validate` is available.
- **Tests and fixtures:** `test/regression.test.js` reads `test/fixtures/regression.json`
  (valid programs with golden output; invalid programs with exact message, code, line
  and column); `test/compiler_stages.test.js` tests each module and cross-stage
  integration. 34 new tests, 355 total. Docs: `docs/ROMEO_COMPILER_STAGES.md`.
- **KB `kb-2026-12-30.6`** adds K-025 (`implemented` in 0.5.0); counts 6 implemented /
  13 future / 2 experimental / 4 rejected.

### Tests

355 tests pass (321 previous + 34 new in `test/compiler_stages.test.js` and
`test/regression.test.js`). No existing behaviour
changed except the intentional example count (13 → 14 → 15) and the top-level parse
error wording (updated in `test/romeo.test.js`) and KB counts/decision list.

## 0.4.0 — 2026-12-30
