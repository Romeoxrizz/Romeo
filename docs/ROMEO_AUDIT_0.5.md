# Romeo 0.5.0 — Repository Audit (2026-12-30)

This is the baseline audit requested before designing the target compiler architecture.
Every number and claim here comes from commands run on the working copy in this
environment. Nothing in this document claims behavior that was not observed.

## 1. Version and git state

- Compiler version: **0.5.0** (`src/index.js`, `package.json`). Version is unchanged.
- Last commit: `5f570da Romeo 0.4.0: compiler, byte strings, for-in, knowledge base, tests and docs`.
- Working tree: **uncommitted changes** on top of 0.4.0. All 0.5.0 work (generics,
  generic data types, traits, JSON CLI, docs, KB) is uncommitted and unpushed.
- Repository location: this is a clone in the chat workspace. The local folder
  `/home/romeo/Documents/romeo` is not reachable from here. Do not assume the clone
  matches GitHub.
- Dependencies: **none**. Pure ES modules run by Node, Bun and the browser playground.

## 2. Test and tooling baseline

- `npm test` (`node --test test/*.test.js`): **321 tests, 321 pass, 0 fail, 35 suites**
  (about 6.5 s wall time in this environment).
- Test files: `test/romeo.test.js`, `test/structs.test.js`, `test/strings_iter.test.js`,
  `test/generics.test.js`, `test/generic_types.test.js`, `test/traits.test.js`,
  `test/knowledge.test.js`.
- `node tools/kb.mjs validate`: **ok: 18 sources, 23 decisions (`kb-2026-12-30.4`)**.
- `romeo check` passes all **15** examples in `examples/`.
- Node version in this environment: v24.22.1.

## 3. Current compiler architecture

Single package, hand-written pipeline, direct AST to Wasm:

```
source text
  -> src/lexer.js    lex()      tokens {type, value, line, col}
  -> src/parser.js   parse()    AST {consts, fns, structs, enums, traits, impls}
  -> src/checker.js  check()    annotated AST + diagnostics + monomorphised instances
  -> src/wasm.js     emitWasm() Uint8Array Wasm module (one module, no IR)
  -> src/runner.js   run()      Node/Bun WebAssembly host + env.* imports
  -> src/cli.js, playground/app.js
```

| File | Lines | Responsibility |
| --- | ---: | --- |
| `src/lexer.js` | 155 | Tokens, keywords, literals, comments, line/col |
| `src/parser.js` | 852 | Recursive-descent parser, raw type syntax, AST with positions |
| `src/checker.js` | 1935 | Const folding, type resolution/layout, generics, traits, declarations, body checking, effects, patterns, diagnostics |
| `src/wasm.js` | 917 | String pool, Wasm types, encoded functions, module assembly |
| `src/index.js` | 33 | `compile(source)` and VERSION |
| `src/cli.js` | 128 | `run`, `build`, `check`, `version`, `--json` |
| `src/runner.js` | 115 | Host imports, instantiate/run, error formatting |
| `src/errors.js` | 13 | `RomeoError` with line/col |
| **Total** | **4148** | No dependencies |

Observations:

- The checker is one large pass set inside one function with closures over shared state
  (types, constants, generic templates, traits, impls, instances). It is the single
  authority today, but it mixes several concerns: const evaluation, type layout,
  generic instantiation, trait resolution, effect checking and expression checking.
- The AST is mutated during checking (constants folded to literals, type annotations
  attached, method calls rewritten to calls, impl methods renamed). There is no
  immutable checked IR boundary.
- Code generation reads the annotated AST directly. There is no IR, no CFG, no
  optimization pass, no SSA, and no machine/register layer.
- Errors are collected in a list. There are no error codes and no separate
  machine-readable suggestion field.

## 4. Type system and language capabilities at 0.5.0

Implemented and tested:

- Scalars `i32`, `f64`, `bool`, `str`; fixed arrays `[T; N]`; structs; enums with
  payloads; nominal typing; no implicit numeric conversion; `as` casts (i32<->f64,
  saturating f64->i32).
- `match` with literal/binding/wildcard/nested enum patterns; syntactic exhaustiveness
  for enums and bool; no guards, alternatives (`|`), or struct patterns.
- Generics: monomorphised generic functions, generic structs/enums, recursive generic
  types, expected-type inference, explicit enum type arguments, 256 instance caps.
- Traits: signatures with `self` receiver, `impl Trait for Type` for concrete types,
  bounds `T: A + B`, static method dispatch lowered to direct calls. No trait objects,
  generic traits/impls, default methods, associated types, or explicit call-site type
  arguments.
- Effects: `needs { Stdio }` only. Unknown effects are errors. Effect propagation is
  transitive through calls, including trait method calls.
- Constants: scalar top-level `const` with folding (i32 wrap, f64 IEEE, strings, len,
  casts, ordered string compare).
- Strings: byte-based immutable `str`; indexing, ordering, `contains`, `starts_with`,
  `ends_with`, `index_of`, `slice`. No Unicode helpers, no string builders.
- Diagnostics: `line:col: message`, "did you mean" suggestions, `--json` CLI output.

Not implemented (confirmed absent from `src/`): modules/imports/packages, associated
types, function types/closures, tuples, rust-style ownership/borrowing, unsafe/FFI,
`Option`/`Result` in the standard library, `?`, checked arithmetic, `panic`, dynamic
lists/maps, user-defined effects, typed IR, optimizer, CFG, contracts, concurrency,
WASI/native targets, incremental cache, LSP/formatter/linter/REPL/debugger/profiler,
fuzzing, verification.

## 5. Memory management behaviour

- Heap objects (structs, enums, arrays, strings created at runtime) live in Wasm linear
  memory and are allocated by a bump allocator (`__alloc` in `src/wasm.js`).
- **Nothing is ever freed.** Memory grows until a Wasm trap on allocation failure.
- Structs, enums and arrays are reference values: `let b = a` shares the same heap
  object; mutation through one alias is visible through the other.
- No pointer type, no raw memory operations, no `free`, no `unsafe` in source.
- Consequence: use-after-free and double-free are not expressible, but leaks and
  unbounded growth are real; long-running programs with untrusted input are at risk of
  memory exhaustion.

## 6. Backend and runtime

- Backend: hand-written Wasm binary emitter (`src/wasm.js`), no external assembler,
  linker, LLVM or native codegen. Output is a single core Wasm module (MVP features
  plus `memory.copy`, `i32.trunc_sat_f64_s`).
- Host imports: `env.print_*` (4), `*_to_str` (3), `out_of_bounds` (1), string helpers
  (6) at fixed indices 0–13. Imports are appended over versions so earlier indices are
  stable.
- Runtime: `runner.js` provides the imports and calls the entry function (`main` by
  default). CLI runs under Node; playground uses the browser's WebAssembly.
- Effects are a compile-time policy: the runner does not grant extra capabilities
  based on the `needs` list yet, because the only effect is `Stdio` (printing).

## 7. Known bugs, gaps and limitations (honest list)

1. No memory reclamation (leaks by design, DoS risk).
2. Integer overflow wraps silently; no checked/saturating variants.
3. No `Option`/`Result` stdlib, no `?`, runtime failures trap through host imports.
4. Trait methods cannot be used as values; no dynamic dispatch; generic traits/impls
   missing.
5. Generic call sites cannot state explicit type arguments.
6. Effects are limited to `Stdio`; no capability values, no `Fs`/`Net`, no test
   substitution; compile-time `needs` is not a sandbox.
7. No modules/namespaces; all top-level names share one global scope (aside from
   `$Trait$Type$method` internal names for impl methods).
8. `match` exhaustiveness is syntactic and conservative; no reachability diagnostics.
9. No optimizer: constant folding happens in the checker; no DCE, inlining, bounds
   check elimination, or loop transforms; all bounds checks execute.
10. No incremental compilation: every `compile()` re-parses and re-checks everything.
11. Deep recursion traps via the Wasm stack; no tail-call guarantee tested.
12. Errors have no stable error codes; JSON output has no suggestion field.
13. Playground UI changes in 0.5 were not visually verified in a browser.
14. The knowledge base's Blood record comes from an earlier inspection (README and
    GitHub API). Direct fetching of `github.com/anomalyco/blood` failed in this session
    (network unavailable), so Blood's internal `compiler/*` directories were **not**
    independently inspected this turn and are not described as verified facts.

## 8. Audit conclusion

Romeo 0.5.0 is a small, dependency-free, correct-by-construction prototype with
generics and static traits, but it has **no IR, no ownership engine, no CFG, no
optimizer, no incremental engine, no stdlib, no capabilities beyond `Stdio`, and no
native target**. The target architecture in
[`ROMEO_TARGET_ARCHITECTURE.md`](ROMEO_TARGET_ARCHITECTURE.md) defines the stages and
contracts needed to close these gaps in dependency order without rewriting the working
compiler in one step.
