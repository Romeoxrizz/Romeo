# Romeo implementation checklist (1.0.0 working tree)

This file tracks the gap between the long-term 1.0 vision and the code that actually
exists, is tested and is documented. Nothing here is checked unless a test or measured
run in this repository backs it. Last updated: 2026-12-31. Baseline before this update:
455 Node tests passed; current working tree: 457 Node tests passed, with Python bridge
tests 10 passed and 2 skipped under `tools/verify-local.sh`.

## Done and verified in this repository

- [x] Lexer, parser, type checker, effect checker, hand-written Wasm backend, no deps.
- [x] `i32`, `f64`, `bool`, `str` (immutable UTF-8 bytes, indexing, ordering, helpers).
- [x] Fixed-size arrays `[T; N]`, bounds checks, repetition, `for i in a..b`, `for x in a`.
- [x] `struct`, `enum` with payloads, `match`, exhaustiveness.
- [x] `const` with compile-time folding; explicit `as` casts; compound assignment.
- [x] Effects in signatures: `needs { Stdio }` with transitive checking.
- [x] **0.5:** generic functions `fn f<T>(...)`, monomorphised per inferred type
      combination, recursion, effects per instance, 256-instance cap
      (`test/generics.test.js`).
- [x] **0.5:** generic structs and enums (`Box<T>`, `Option<T>`, `Result<T, E>`,
      recursive `List<T>`/`Tree<T>`), monomorphised cached layouts, constructor and
      expected-type inference, explicit enum type arguments `Option::<i32>::None`,
      generic enum patterns and exhaustiveness (`test/generic_types.test.js`,
      `examples/option_result.romeo`).
- [x] **0.5:** traits, impl blocks, generic bounds and static method dispatch (K-023):
      `trait` signatures with `self`, `impl Trait for Type`, `fn f<T: A + B>`,
      compile-time resolution to direct calls, signature/ambiguity/bound diagnostics
      (`test/traits.test.js`, `examples/traits.romeo`).
- [x] **0.5:** semantic compiler refactor (K-025): extracted `src/types.js`, `src/diag.js`,
      `src/const_eval.js`, `src/layout.js`, `src/traits.js`, `src/context.js`,
      `src/abi.js`, `src/constants.js`, `src/pipeline.js`; explicit compiler context;
      structured diagnostic codes/severity/context/suggestion (human output unchanged);
      regression fixtures (`test/compiler_stages.test.js`, `test/regression.test.js`,
      `test/fixtures/regression.json`, `docs/ROMEO_COMPILER_STAGES.md`).
- [x] **0.5:** "did you mean ...?" suggestions for unknown variables, functions, types
      and struct fields (`test/generics.test.js`).
- [x] **0.5:** `romeo check|build|run|version --json` machine-readable output
      (`test/generics.test.js`).
- [x] CLI `run` / `build` / `check` / `version`; browser playground (13 samples);
      `npm test` runs on current Node.
- [x] Versioned, searchable knowledge base (`knowledge/`, `tools/kb.mjs`,
      `kb-2026-12-30.6`), decisions K-004, K-023 and K-025 marked implemented with evidence.
- [x] Conservative per-iteration temporary reclamation for eligible pure `while` and
      counted `for` bodies on Wasm and native C; interpreter/Wasm/native output parity
      and returned-string validity are covered by `test/backend_parity.test.js`.
- [x] Docs: spec 0.5, README, CHANGELOG, ROADMAP, architecture, security, memory model,
      compiler design, benchmarks, contributing.

## Implemented but limited (honest limits)

- Traits give static method dispatch and bounds on generic functions, but there are no
  trait objects (`dyn`), generic traits/impls, default bodies, associated types or
  methods without `self`. Type arguments at function call sites are inferred only; only
  enum constructors accept explicit `Name::<...>::Variant` syntax. Nullary generic enum
  variants need an expected type (`let` annotation, return type, field, ...) or explicit
  type arguments.
- No standard library yet: `Option`, `Result`, `List` are user-written declarations,
  not built-in modules; there is no `?` operator or checked arithmetic.
- Memory is bounds-checked and has conservative function-frame and loop-body
  reclamation, but **not leak-free**: escaping heap references can accumulate. The
  compiler does not enforce general ownership or borrow rules; structs/enums/arrays are
  reference values with shared mutation.
- Strings are byte-based; no Unicode character APIs, splitting, trimming, formatting.
- Numbers are `i32` and `f64` only; integer overflow wraps; no checked arithmetic yet.
- Effects are limited to `Stdio`; no user-defined effects, `Fs`/`Net`, or capability
  values.
- No modules, imports, packages, standard library modules, or dynamic collections.
- No closures, function values, methods, traits, tuples, destructuring, iterators.

## Not started (from the 1.0 vision)

- [ ] Trait objects/dynamic dispatch, generic traits/impls, default method bodies,
      associated types; explicit type arguments at function call sites.
- [ ] `Option`/`Result`, `?`, checked arithmetic, `panic`.
- [ ] Production memory model (regions/RC/GC) and safe resource cleanup.
- [ ] Typed IR, optimization passes (DCE, inlining, loop opts, escape analysis, CSE…),
      incremental compilation, debug/release profiles.
- [ ] Native targets (x86-64, ARM64, Windows, macOS, Linux), WASI, cross-compilation,
      link-time / profile-guided optimization, SIMD.
- [ ] Concurrency: async/await, structured concurrency, tasks, channels, threads, sync.
- [ ] Standard library modules (collections, math, time, fs, net, HTTP, crypto, JSON,
      compression, databases, logging, testing, randomness, process, env).
- [ ] Modules/namespaces/visibility and a package manager with lockfiles, integrity
      checks and reproducible builds.
- [ ] Tooling: formatter, linter, test runner, doc generator, LSP/IDE integration,
      debugger, profiler, REPL, project generator, security auditor, benchmark runner.
- [ ] Interoperability: C/C++ FFI, WASI, translation frontends with canonical IR and
      differential testing.
- [ ] Security infrastructure beyond the current type/effect/bounds checks: capability
      permissions, sandbox policy, vetted crypto, fuzzing harness, reproducibility,
      threat-model tests.
- [ ] Fair cross-language benchmarks with published methodology and raw results.
- [ ] Version 1.0 release: complete specification, migration guide, reproducible
      artifacts, broad ecosystem.

## How to continue

Pick the next item in dependency order (suggested: string helpers/`Option`/`Result`
stdlib → memory reclamation → modules/stdlib → IR/optimizer → tooling). For each item: write the
semantics in `docs/ROMEO_SPEC.md`, implement in `src/`, add positive and negative tests
in `test/*.test.js`, update the KB decision status/evidence, update README/CHANGELOG,
and run `node tools/kb.mjs validate` plus the full test suite before calling it done.
