# Romeo — Language Research and Comparison Matrix

Status: Phase 0 survey (originally for Romeo **0.2**), kept as historical research
narrative.
Scope: what Romeo should adopt, improve, redesign, or deliberately avoid, and why.

> **Maintained source of truth:** research is now recorded and searched in the
> versioned knowledge base [`../knowledge/README.md`](../knowledge/README.md)
> (`kb-2026-12-30.1`: 18 sources, 22 decisions `K-001`…`K-022`, queryable with
> `node tools/kb.mjs search|list|show`). That KB carries the current URLs, licenses,
> verification dates and decision statuses; this document is the longer Phase 0
> narrative and may contain older URLs or claims. Metadata and licenses in the KB were
> re-verified on 2026-12-30 against primary sources (MLIR is developed inside
> `llvm/llvm-project`; Zig's repository moved to Codeberg; Blood's performance claims
> are unreproduced project claims and its ideas are recorded as experimental/future
> only). When the two disagree, the KB and the shipped code/tests win.

> **Method and honesty note.** This document is engineering research written from the
> author's knowledge of language documentation, specifications, compiler sources, and
> academic literature (listed at the end). It is **not** a fresh benchmark study: no
> benchmark numbers appear here unless they were measured in this repository, because
> copied numbers age badly and are usually not reproducible. Claims marked *(verify)* are
> beliefs to re-check against primary sources before being relied on for a design
> decision. Anything about Romeo itself is measured against the code in this repo.

---

## 1. What the survey is for

Romeo's mission is to combine *Python's accessibility, Rust's safety philosophy,
C/C++'s systems reach (eventually), Go's simplicity, Julia's numerics, Haskell's type
ideas, Zig's explicitness, and JavaScript's reach* — without being a clone of any of
them. Surveying languages is only useful if it ends in decisions. Each language below is
summarised as: what works, what it costs, what Romeo takes, what Romeo refuses.

Romeo's constraints (from the 0.1 baseline and the mission brief):

- a **small, dependency-free compiler** that runs in Node, Bun, and the browser;
- **WebAssembly** as the first-class target (small modules, sandboxed execution);
- **static types + declared effects** (`needs { ... }`) as the core safety story;
- **incremental delivery**: every phase ships working, tested software.

---

## 2. Language-by-language findings

### Python
- **Works:** lowest-friction syntax; "batteries included" stdlib; if/else as expressions;
  one obvious way to format strings; REPL-driven exploration; huge ecosystem.
- **Costs:** dynamic typing pushes most errors to runtime; the GIL constrains CPU-bound
  threads *(verify: free-threaded builds are changing this)*; packaging and environments
  remain confusing; bytecode + interpreter startup is heavy for tiny CLI tools.
- **Romeo takes:** indentation-free but terse block syntax, `if` as an expression, value
  semantics for strings, REPL/playground as a first-class learning surface.
- **Romeo refuses:** implicit truthiness and implicit coercions (`1 + "a"`), runtime-only
  name resolution for program logic, a mandatory heavy runtime.

### C
- **Works:** tiny, predictable, ubiquitous ABI; nothing hides the machine; compiles fast.
- **Costs:** undefined behaviour (overflow, aliasing, out-of-bounds) is the security
  problem of the last 30 years; manual memory management; no generics or modules beyond
  the preprocessor.
- **Romeo takes:** explicit types, a stable C-compatible calling story later (Phase 10),
  small output.
- **Romeo refuses:** undefined behaviour in safe code. Romeo's integer overflow wraps
  *defined*, division by zero traps.

### C++
- **Works:** zero-cost abstractions, RAII, templates, huge domain coverage.
- **Costs:** enormous language and toolchain complexity; slow builds; template error
  messages; multiple escape hatches into UB.
- **Romeo takes:** zero-cost ambition, destructor-style resource release (later, as
  deterministic drop or region end), value types as the default.
- **Romeo refuses:** the feature count. Every Romeo feature must fit in the spec and in
  the single-pass mental model of a beginner.

### Rust
- **Works:** ownership/borrowing gives memory safety without GC; `Result`/`Option` with
  `?`; exhaustive `match`; traits; excellent tooling (cargo, clippy, rustfmt, rust-analyzer);
  clear compile errors.
- **Costs:** borrow-checker learning curve; long compile times on large crates; async
  Rust complexity; large binaries and heavy generic monomorphisation for small programs.
- **Romeo takes:** `Result`/`Option`-style error handling (planned), exhaustive matching
  (planned), traits as a small set of built-in capabilities first (planned), "make
  unsafe explicit" (a future `unsafe` boundary for FFI only).
- **Romeo refuses — for now:** lifetimes in the surface syntax at 0.x. Romeo's first
  memory story is *regions + checked array/string access + no free* (leak-safe), then
  ownership arrives as an opt-in upgrade, not as a prerequisite for writing a loop.

### Go
- **Works:** smallest useful language; fast compiles; goroutines + channels that
  non-experts can use; one formatting style; strong stdlib; static binaries.
- **Costs:** limited type system; `nil` panics; silent interface satisfaction can obscure
  intent; error handling verbosity *(opinion)*; GC in every binary.
- **Romeo takes:** simplicity budget, one formatter style (`romeo fmt`, planned),
  channels/structured concurrency design (planned), fast `check`.
- **Romeo refuses:** `nil`; mandatory GC; zero-value magic that hides missing
  initialisation (Romeo requires every binding to be initialised).

### Java / C#
- **Works:** managed memory with good tooling; strong nominal types; JIT peak
  performance; huge standard libraries; C# has real value types, `async/await`, LINQ.
- **Costs:** VM startup and memory floor; ceremony (`class` wrappers everywhere);
  platform coupling; runtime reflection complexity.
- **Romeo takes:** structured concurrency model from C#/Kotlin (`async`/`await` semantics,
  cancellation as part of scope exit), nominal types with clear names.
- **Romeo refuses:** mandatory VM, mandatory classes, huge startup.

### JavaScript / TypeScript
- **Works:** universal reach; TypeScript proves that optional/gradual static types over a
  dynamic core can be pragmatic; structural typing for data shapes; excellent editor UX.
- **Costs:** JS has coercion and `undefined`/`null` footguns; TS types are erased and
  unsound at boundaries (`any`, casts); npm supply-chain and runtime instability.
- **Romeo takes:** the compiler-in-JS distribution trick (zero install), structural
  shapes in the future type system where they help, `type`-level inference for `let`.
- **Romeo refuses:** erased types, `any` escape hatch, implicit coercion.

### Swift / Kotlin
- **Works:** modern developer experience: optionals with `?`, `?.`, `??`; value types +
  reference types; named/default arguments; multiplatform ambitions; null-safety built
  into the type system (Kotlin).
- **Costs:** Apple/Google platform gravity; large toolchains; compile times.
- **Romeo takes:** `?`-style optional sugar if `Option` is added (planned), clear
  distinction between value and reference semantics (Romeo: primitives by value, arrays
  are references — documented), property-style readability for method calls later.
- **Romeo refuses:** platform-specific language dialects.

### Zig
- **Works:** explicit allocators, explicit casts, no hidden control flow, `comptime`,
  excellent cross-compilation, small language, C interop.
- **Costs:** very young ecosystem; manual memory is error-prone for beginners;
  metaprogramming is a new thing to learn.
- **Romeo takes:** explicit casts (`x as f64`, never silent), explicit allocation
  strategy later, "no hidden control flow" (Romeo has no operator overloading, no
  implicit conversions, no hidden exceptions).
- **Romeo refuses:** making the allocator a parameter of every type; Romeo starts with a
  single module-owned heap and adds arenas later.

### Nim
- **Works:** Python-like syntax compiled to C/JS with multiple memory strategies
  (GC, ARC, ORC); metaprogramming; pragmas.
- **Costs:** many knobs, surprising C interop edge cases, smaller ecosystem.
- **Romeo takes:** the idea that memory strategy is a *compiler option* (Romeo: "regions
  now, optional GC / ownership later"), and transpile-free native output through our own
  or LLVM backend later.
- **Romeo refuses:** too many strategies simultaneously; pick one default and document it.

### Julia
- **Works:** multiple dispatch, fast numerical code from dynamic-looking syntax, great
  REPL and notebook story, unit/dimensional libraries; JIT specialisation.
- **Costs:** time-to-first-plot (JIT latency), package precompilation friction, weak
  static guarantees for large programs, memory footprint.
- **Romeo takes:** first-class numeric and math library ambitions (fixed-width now,
  `bigint`/`rational`/units later), `to_str`-style convenience without magic.
- **Romeo refuses:** JIT as the only execution mode; runtime dispatch as default.

### Haskell / OCaml
- **Works:** algebraic data types + exhaustive `match`; `Option`/`Result`; type inference;
  purity tracked in types (Haskell's IO monad, OCaml 5's effect handlers); modules and
  functors.
- **Costs:** steep learning curve; laziness-by-default is hard to reason about for
  performance (Haskell); tooling friction (OCaml opam/dune, Haskell cabal/stack).
- **Romeo takes:** ADTs + pattern matching (planned 0.3), expression-oriented blocks,
  **effects in the type system** — Romeo's `needs { Stdio }` is a deliberately simple
  effect row compared to Koka/Frank/OCaml 5 handlers: only declared effects gate calls,
  no handlers yet.
- **Romeo refuses:** lazy evaluation by default; monads as the only way to do I/O.

### Elixir / Erlang
- **Works:** "let it crash" supervision trees, lightweight processes, message passing,
  hot code reloading, fault isolation, phenomenal uptime.
- **Costs:** dynamic typing; BEAM startup and numeric performance limits; ecosystem
  concentrated in web/telecom.
- **Romeo takes:** structured concurrency and supervision later; hot reload as a dev
  feature (our incremental work feeds it).
- **Romeo refuses:** green-thread-per-process runtime as a baseline cost.

### Fortran
- **Works:** array-first numerics, decades of battle-tested libraries (BLAS/LAPACK),
  still fast for loops the compiler can vectorise.
- **Costs:** archaic corners, poor string/generic facilities, weak modularity.
- **Romeo takes:** array slices and numeric intrinsics as future stdlib; contract that
  tight numeric loops are a benchmark target.
- **Romeo refuses:** column-major-only assumptions baked into the language.

### Ada
- **Works:** strong typing for ranges/subtypes, contracts, tasking built into the
  language, safety-critical process pedigree.
- **Costs:** verbosity, small ecosystem, tooling cost.
- **Romeo takes:** range/refinement types as a research direction (e.g. `i32` plus
  "provably in bounds" facts to remove checks), explicit contract style if `where`
  clauses arrive.
- **Romeo refuses:** verbosity that hides the program's logic.

### D
- **Works:** GC + manual control (`@nogc`), slices built in, fast compilation, C++-ish
  reach with saner defaults.
- **Costs:** split memory strategies confuse newcomers; tooling fragmentation.
- **Romeo takes:** slices as first-class views (planned: `str` is already a
  pointer+length slice; arrays will gain safe slicing).
- **Romeo refuses:** mixing multiple memory models in the default surface syntax.

### Carbon
- **Works:** a serious attempt at C++ interop and migration without C++'s baggage;
  generics designed for checked performance; explicit evolution process.
- **Costs:** very early, toolchain immature.
- **Romeo takes:** the "migrate incrementally, not rewrite everything" goal (later
  C ABI / WASI interop and a migration guide for small programs).
- **Romeo refuses:** designing a language around legacy compatibility before having
  users; Romeo is tiny and can change pre-1.0.

### WebAssembly
- **Works:** sandboxed by construction (no raw memory access outside linear memory, no
  arbitrary jumps), compact binary format, runs identically in Node/Bun/browsers/edge,
  typed stack machine that maps cleanly from an AST; WASI gives a portable syscall-ish
  layer; GC proposal and component model are emerging.
- **Costs:** linear-memory confinement is both a feature and a limit; no native threads
  without shared memory; stack traces and debugging are poor without source maps;
  integer/float traps must be handled in the language design.
- **Romeo takes:** Wasm as the first target with a **hand-written encoder** (no LLVM at
  0.x), one page-aligned memory, strings as `[len][bytes]` slices, and a single import
  boundary (`env.*`). Later: WASI target, native backend, source maps.
- **Romeo refuses:** pretending Wasm is the only target long-term, or claiming
  "native speed" without benchmarks.

### Assembly
- **Works:** complete control, exact cost visibility, the ground truth for what any
  higher-level construct compiles to.
- **Costs:** unportable, unreadable, unsafe by default.
- **Romeo takes:** the habit of reading generated code (Romeo's examples are small
  enough to disassemble and compare), and simplicity that keeps codegen predictable.

### Blood (sibling project in this workspace)
- **Works:** a real pre-alpha language at 0.0.28 with thousands of `.blood` files:
  ownership checking, structured concurrency, services (`needs { std.sys.Fs }`),
  property tests, model checking, native + Wasm targets, packages, docs, editor support.
- **Costs:** 511 MB repo, Rust bootstrap + Clang toolchain, pre-alpha warnings (ownership
  gaps, unaudited crypto), long build times.
- **Romeo relationship:** Romeo is not a competitor; it is the readable miniature of the
  same philosophy (effects in signatures, static checks, wasm). Ideas Romeo borrows:
  `needs { Fs, Stdio }` multi-effect syntax (already general in the checker), `provide`
  test substitution and determinism are recorded as future work; Romeo keeps its
  zero-install JS compiler as its identity.

---

## 3. Comparison matrix

Legend: **Adopt** = take essentially as-is · **Improve** = same idea, simpler or safer ·
**Redesign** = keep the goal, change the mechanism · **Avoid** = deliberately reject for
Romeo 1.0 scope.

| Language | Idea | Decision | How it lands in Romeo |
| --- | --- | --- | --- |
| Python | readable blocks, `if` expressions, stdlib | Adopt | syntax today; stdlib phases 4+ |
| Python | dynamic types | Avoid | static checker rejects before run |
| C | explicit ABI, tiny runtime | Adopt | Wasm import surface; C ABI later |
| C | undefined behaviour | Avoid | wrap-defined ints, traps for bugs only |
| C++ | zero-cost abstractions | Improve | no hidden costs; measure before claiming |
| C++ | template/Turing-complete compile time | Avoid | generics limited to monomorphised type params |
| Rust | ownership, `Result`, `match`, traits | Improve | region memory first; ownership later, opt-in |
| Rust | heavy generic compile times | Avoid | single-file fast check; incremental cache |
| Go | simplicity, channels, one format | Adopt | simplicity budget; fmt/lint in phase 7 |
| Go | `nil`, silent zero values | Avoid | initialise-before-use; `Option` planned |
| Java/C# | VM + GC runtime | Avoid as default | optional GC strategy, never mandatory |
| Kotlin/Swift | null-safety, `?.`/`??` | Improve | `Option`/`Result` + `?` sugar planned |
| JS | zero-install reach | Adopt | compiler in JS, browser playground |
| TS | inference + structural convenience | Improve | local inference only; nominal APIs |
| TS | `any`, erased types | Avoid | no escape hatch; explicit `unsafe` only for FFI |
| Zig | explicit casts, explicit control | Adopt | `x as f64`; no implicit conversions |
| Zig | allocator everywhere | Avoid (for now) | single heap, arenas later |
| Nim | memory strategy as an option | Adopt | "memory model = compiler mode" planned |
| Julia | numeric ergonomics, units | Improve | math stdlib + unit analysis later |
| Julia | JIT-first execution | Avoid | AOT Wasm is the default |
| Haskell/OCaml | ADTs, effect tracking, expression blocks | Improve | effects now; ADTs/match in 0.3 |
| Haskell | laziness by default | Avoid | eager evaluation, predictable cost |
| Erlang/Elixir | fault isolation, hot reload | Improve | structured concurrency later; hot reload as dev feature |
| Fortran | array numerics, tight loops | Adopt | slices + numeric stdlib later |
| Ada | range/refinement types | Improve | "in-bounds facts" research item |
| D | slices, GC optional | Improve | `str` already a slice; safe slicing later |
| Carbon | incremental migration, C++ interop | Improve | C ABI/WASI later, not legacy-first design |
| WebAssembly | sandbox, compact binaries, portability | Adopt | first target; hand-written encoder |
| WebAssembly | poor stack traces | Improve | source maps planned |
| Assembly | exact cost visibility | Adopt | small disassemblable output |
| Blood | services/effects, testing, ownership | Improve | effect declarations now; rest on roadmap |

---

## 4. What Romeo adopts in the near term (and why)

Ordered by dependency, not by wish:

1. **Static types already exist** — extend the *checker's type representation* from
   primitive strings to structured types (arrays now; structs/enums/generics next).
2. **Explicit casts** (`as`) before adding more numeric types, so `i32`/`f64`/unsigned
   never mix silently. Saturating float→int, exact widening int→float.
3. **Fixed-size arrays, bounds-checked**, with literal/repetition construction and safe
   `len`. They unlock real programs (tables, buffers, game boards) without committing to
   a GC or a dynamic allocator design.
4. **`for … in a..b` + `break`/`continue` + compound assignment** — the everyday control
   flow every learner expects, compiled to structured Wasm blocks.
5. **`const` declarations with constant folding** — needed so array lengths and later
   `match` patterns can be compile-time values, and the first optimisation pass with a
   differential test against an interpreter.
6. **Multi-effect declarations** (`needs { Stdio, Fs }` syntax is already grammar; only
   `Stdio` is known) and the `Fs` capability in the *next* milestone, together with a
   real I/O surface (WASI or host imports).

Deliberately **not** in 0.2: structs, enums, `match`, generics, modules/imports, closures,
a GC, native codegen, package manager, LSP. Each is a milestone of its own (see
`ROADMAP.md`); none gets a fake placeholder.

---

## 5. Open research questions (with status)

| # | Question | Status | Notes |
| --- | --- | --- | --- |
| R1 | Can bounds checks be elided using a small range analysis on `for i in 0..len(a)` loops? | Open | Needed before any "fast as C" claim for array code; benchmark harness first. |
| R2 | Region-based freeing: can string/array lifetimes be scoped to a function/block without annotations in the common case? | Open | Prerequisite for long-running programs; see memory model in ARCHITECTURE. |
| R3 | Is a single "capability row" (`needs { Fs, Stdio }`) enough, or do effects need polymorphism (`fn map(...) needs { E }`)? | Open | Effect polymorphism interacts with generics; needed before stdlib containers. |
| R4 | Incremental checking with function-level granularity: what cache key is sound for the current checker? | Open | Prototype: hash(source) per file; function-level requires dependency graph; not yet built. |
| R5 | Wasm module size vs. abstraction: measure array/struct features against the 484 B baseline. | Partially measured | 0.2 examples are measured in README; no cross-language claims yet. |
| R6 | Native backend: Wasm→C or Wasm→native via LLVM, vs. a second direct codegen? | Open | Deferred until the language core is stable; "LLVM where beneficial". |
| R7 | Saturating vs. trapping float→int conversion: which gives fewer surprising bugs? | Decided | Saturating (no trap) + document; wrapping for arithmetic. |
| R8 | Can `let` vs `let mut` be enforced without verbose annotations? | Decided | `let` is mutable today; mutability keyword change would break 0.1 code — revisit before 1.0 with a migration. |

---

## 6. Sources

Primary references consulted for this survey (editions current as of 2026; re-check
before citing specifics in a paper):

- Python Language Reference and Tutorial; PEP 703 (free-threaded CPython).
- C11 (ISO/IEC 9899:2011); C++20/23 standard drafts (eel.is/c++draft).
- *The Rust Programming Language*; The Rust Reference; Rustonomicon; Cargo Book.
- Go Language Specification; *Effective Go*; Go blog on goroutines/scheduler.
- Java Language Specification; C# Language Reference.
- ECMAScript Language Specification (ECMA-262); TypeScript Handbook.
- Swift Programming Language book; Kotlin Language Specification.
- Zig Language Reference; Zig `comptime` docs.
- Nim Manual (memory management: refc, ARC, ORC).
- Julia Manual (multiple dispatch, JIT, precompilation).
- Haskell 2010 Language Report; OCaml Manual (modules, effects in OCaml 5).
- Elixir/Erlang docs (OTP, supervision trees, BEAM).
- Fortran 2018 standard drafts; BLAS/LAPACK; Ada 2022 Reference Manual.
- D Language Specification (GC, `@nogc`, slices); Carbon Language design docs.
- WebAssembly Core Specification 2.0; WebAssembly JS API; WASI Preview 1/2.
- Koka language docs and papers on effect rows (Leijen); Frank (Lindley/Lindley–McBride–McLaughlin).
- "Crafting Interpreters" (Nystrom) for single-pass compiler patterns; Wren docs.
- Blood language README, guide, and `blood-snake` project in this workspace (v0.0.28).
- Romeo 0.1–0.2 source and tests in this repository (baseline: 77 tests, 1,412 lines).
