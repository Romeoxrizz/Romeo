# Romeo 0.5.0 compared with other languages (2026-12-30)

Scope: what Romeo **actually has today** (verified in this repository: 321 tests pass,
`romeo check` passes 15 examples) against the languages studied in
[`../knowledge/`](../knowledge/README.md): Python/CPython, C/Clang, C++, Rust, Go, Zig,
Julia, Swift, Java/C#, JavaScript/TypeScript, Haskell, and Blood, with WebAssembly as
the current target and LLVM/MLIR as compiler infrastructure.

Honesty rules for this comparison:

- Facts about Romeo come from this repository's code, tests and docs.
- Facts about the other languages come from their official documentation as recorded
  in the knowledge base, plus widely documented public facts. No benchmark was run
  here, so no speed ranking is claimed.
- Blood's internal compiler directories could not be fetched this session; only its
  earlier verified README/metadata record is used.
- "Missing" means not implemented in Romeo 0.5.0, not impossible.

## 1. Short answer

Romeo 0.5.0 is a **small, clean, dependency-free prototype**. It is not yet comparable
to Rust, Go, Swift, C# or even Zig as a general-purpose language. It has a few
genuinely modern pieces (monomorphised generics, static traits with bounds, one
checked effect, bounds-checked Wasm output, JSON diagnostics), and it is very small
(about 4,150 lines, zero dependencies). It lacks memory reclamation, a standard
library, modules, concurrency, native targets, tooling, package ecosystem, ecosystem
libraries and measured performance. Against mature languages it loses on almost every
axis except compiler size and simplicity. Against Blood it is far less ambitious, but
its small set of features is actually implemented and tested.

## 2. Scorecard against Romeo 0.5.0

Legend: **yes** = implemented and tested; **part** = limited subset; **no** = absent.

| Language | Type system | Generics | Traits/classes | Memory reclamation | Concurrency | Effects/security gates | Stdlib | Tooling (fmt/lint/LSP) | Package ecosystem | Native target |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Romeo 0.5.0** | static, nominal, small | yes (monomorphised, 256 cap) | part (static traits + bounds, no dyn/generic impls) | no (bump allocator, leaks) | no | part (one effect: `Stdio`) | no | no | no | no (Wasm only) |
| Python | dynamic + optional hints | hints only | classes | yes (refcount + GC) | threads, asyncio | no (runtime sandbox only) | huge | yes | huge | CPython is native (C) |
| C (Clang) | weak static | no | no | manual | threads/atomics | none (OS-level) | small | yes | large | yes |
| C++ | strong static, complex | templates | classes/virtual | manual/RAII/smart pointers | yes | none | large | yes | huge | yes |
| Rust | strong static, affine types | yes | yes (traits, dyn, associated types) | yes (ownership, no GC) | yes (Send/Sync, async) | no language effect system | large | yes | large | yes |
| Go | static, simple | yes (limited) | interfaces (dynamic) | yes (GC) | goroutines/channels | no | large | yes | large | yes |
| Zig | static, comptime | comptime generics | no (comptime duck typing) | manual + allocators | threads/atomics | no (safety modes) | small-mid | yes | growing | yes |
| Julia | dynamic, rich parametric | yes (JIT specialisation) | multiple dispatch | yes (GC, tracing) | tasks/threads | no | large | yes | large | via LLVM/JIT |
| Swift | strong static | yes | protocols + existentials | yes (ARC) | async/await, actors | no | large | yes | large | yes |
| Java / C# | static, OO | yes (erased/reified) | classes/interfaces | yes (GC) | yes (threads, async) | no (runtime sandbox partly) | huge | yes | huge | yes (VM/JIT) |
| JS / TypeScript | dynamic (TS adds types) | TS: yes | classes/prototypes | yes (GC) | event loop, workers | no (browser sandbox) | small (host APIs) | yes | huge | via JIT/runtimes |
| Haskell | very strong, pure | yes (type classes) | type classes | yes (GC) | lightweight threads | purity/IO type | large | yes | moderate | yes |
| **Blood** | research: ownership, traits, effects, verification | planned | planned | ownership (pre-alpha, known gaps) | planned structured | compile-time services | planned large | planned | planned | planned native + Wasm |

## 3. Axis-by-axis comparison

### 3.1 Syntax and grammar

- Romeo: small grammar, readable, expression-oriented, no newline sensitivity,
  semicolons only inside array syntax. About 25 keywords, fixed `let`, `fn`, `match`.
- Python: shortest syntax for many tasks; indentation-sensitive; dynamic.
- Rust/C++: much larger grammar (lifetimes, macros, ownership syntax, operator
  overloading).
- Go/Zig: simple like Romeo; Go forbids unused variables, Zig has `comptime`.
- Romeo advantage: easy to parse and teach, small parser (about 850 lines including
  traits, generics and diagnostics).
- Romeo gap: no modules, imports, closures, tuples, methods on structs outside traits,
  string interpolation, or formatting.

### 3.2 Type system and generics

- Romeo has static nominal types, no null, no implicit number conversion, string,
  arrays with compile-time length, structs, enums with payloads, exhaustive pattern
  matching (syntactic), monomorphised generic functions/types, traits with bounds and
  static dispatch. That core is closer to Rust than to Python or JS, but much smaller.
- Missing versus Rust/Swift/Haskell/Julia: inferred local variables are limited to
  generic constructors; no associated types, no trait objects, no generic impls, no
  function types/closures, no type classes with laws, no row/refinement/dependent types,
  no operator overloading, no type-level computation beyond `const` array lengths.
- Versus Go: Romeo has generics and nominal structs; Go has interfaces, methods on any
  type, and a much more complete type system in practice.
- Versus Zig: Zig's `comptime` is more powerful for metaprogramming; Romeo has checked
  traits and effects that Zig does not.
- Versus Python/JS: Romeo is statically typed and catches errors at compile time;
  those languages offer libraries and speed of writing that Romeo lacks.

### 3.3 Traits, methods, dispatch

- Romeo: `trait` with `self` methods, `impl Trait for Type`, bounds `T: A + B`,
  compile-time resolution to direct calls, no vtable. Checked signatures, ambiguity
  errors, effect-checked methods.
- Rust: full traits, associated types, default methods, generic impls, `dyn Trait`,
  trait objects, coherence rules. Romeo has the static core only.
- Swift protocols: similar power, plus existentials and extensions. Romeo lacks these.
- Go interfaces: implicit satisfaction, dynamic dispatch; Romeo is explicit and
  static, with no runtime interface values.
- Julia multiple dispatch: more flexible; Romeo keeps single-owner static methods.

### 3.4 Memory management

- Romeo: heap objects in Wasm linear memory, bump allocator, never freed. Structs,
  enums and arrays are shared references with aliasing. Bounds checks everywhere.
  No pointer type, no free, no unsafe.
- Result: memory safety (no use-after-free, no double free) is achieved by **never
  freeing** — at the cost of leaks and memory exhaustion. That is safe but not
  sustainable for long-running applications.
- Python/Go/Julia/Java/C#/JS: garbage collection or reference counting (Swift ARC),
  convenient, with pauses or overhead.
- Rust: compile-time ownership without GC; the strongest practical model, with a
  steeper learning curve.
- Blood: ownership without lifetime parameters (pre-alpha, README warns of gaps).
- Zig: explicit allocators and manual control; safety checks depend on build mode.
- Romeo gap: no ownership, borrows, moves, destruction, arenas, reference counting or
  GC. This is the single biggest gap before Romeo can run real applications.

### 3.5 Concurrency

- Romeo: none. No tasks, threads, async/await, channels, atomics or mutexes.
- Every mature language above has threads; Go/Julia/Swift/JS have lightweight tasks or
  async; Rust has async plus thread-safety types; Blood plans structured concurrency.
- Gap: very large. Must wait for the ownership/memory model and effects first.

### 3.6 Effects, failure and security

- Romeo: `needs { Stdio }` checked transitively; effect must be declared by callers;
  errors are compile-time. Not a runtime sandbox; no filesystem, network, clock,
  randomness or FFI yet.
- Blood: compile-time services that tests can substitute (target design).
- Haskell: purity encoded in types (IO monad).
- Rust/Zig/Go/Swift/C/C++/Python: no language effect system. Security comes from OS
  sandboxing, Wasm sandbox, Rust ownership, etc.
- Romeo opportunity: extend `needs` to real capabilities checked at the host boundary.
  That would be a real differentiator, but it does not exist yet.
- No language is "unhackable". Romeo's honesty rule: no secret syntax is security.

### 3.7 Standard library and ecosystem

- Romeo: none (users write `Option`, `Result`, `List`, traits and helpers by hand).
  `print`, `len`, `to_str`, string helpers are built in. Plus is `println`/collections.
- Python, Java/C#, Go, Swift, Rust, Julia: large standard libraries and package
  registries with hundreds of thousands of packages.
- Zig: small stdlib plus a growing package system; C: small language, large system
  libraries; Haskell: large library set on Hackage.
- Blood: plans a batteries-included stdlib; none of it is usable from Romeo.
- Gap: very large. Romeo cannot build a website, HTTP service, database app, GUI or
  AI app today without new library support.

### 3.8 Performance

- Romeo: no measurements against other languages. Wasm output is small for tiny
  programs (in the kilobytes), compile time is fast because the compiler is small.
  Every bounds check runs; no optimizer. Monomorphisation and direct calls avoid
  dispatch cost. String operations partly run in the JavaScript host (concatenation,
  comparison, slicing), which can be slower or faster than native depending on the
  engine.
- Rust/C/C++/Zig: native code with optimizing backends (LLVM or self-hosted); fastest
  for systems work.
- Go/Java/C#/Swift/Julia: optimized ahead-of-time or JIT, fast enough for servers and
  numerical work; startup/tail concerns vary.
- Python/JS: dynamic languages, usually slower on tight loops, but with highly
  optimized C extensions or JITs.
- Blood claims smaller Wasm than Rust (unverified claim in its README).
- Verdict: Romeo cannot claim to be faster than any of these. There is no benchmark
  suite and no optimizer. Speed is a goal, not a result.

### 3.9 Tooling and developer experience

- Romeo: `romeo run/build/check/version`, `--json` diagnostics, browser playground,
  knowledge-base tool. Missing: formatter, linter, LSP, debugger, profiler, REPL, doc
  generator, test runner, benchmark runner, package manager, templates, build system.
- All mature languages have most of these; Rust/C#/Swift/Go have first-class
  formatters, linters, package managers, LSPs and debuggers.
- Romeo advantage: tiny compiler that is easy to read and extend; machine-readable
  JSON output; error messages with "did you mean" hints.
- Romeo gap: huge relative to every mature language.

### 3.10 Targets, interoperability and deployment

- Romeo: core Wasm only, run by Node/Bun or a browser. No WASI, no native
  x86-64/ARM64, no C FFI, no JS interop beyond host imports, no cloud/container
  packaging. A website or API server is not buildable yet.
- Rust/Go/Zig/C/C++/Swift: native targets across OSes and architectures; FFI to C;
  WASI support in several; cross-compilation.
- Java/C#/JS: run on VMs/runtimes everywhere; huge web/server ecosystems.
- Python/Julia: native interpreters/JITs with C interop.
- Blood: plans native + Wasm, pre-alpha.
- Romeo gap: large.

### 3.11 Compiler architecture and incrementality

- Romeo: lexer → parser → checker → Wasm directly; no IR, CFG, optimizer or
  incremental engine. Checker is one large module (about 1,900 lines).
- Rust (rustc): query-based incremental compilation, MIR, LLVM backend, borrow checker.
- Go: fast compiler, SSA backend, no borrow checker.
- Zig: self-hosted compiler, comptime evaluation, LLVM + own backends.
- Swift: SIL IR, LLVM; Julia: typed SSA IR + LLVM JIT; Blood: reported multi-stage
  compiler with query, ownership, prove, BIR/IR and LLVM directories (not verified
  here).
- Clang/LLVM/MLIR: industrial multi-level IR infrastructure with verifiers.
- Romeo's target design (`docs/ROMEO_TARGET_ARCHITECTURE.md`) covers stages A–U, typed
  HIR/MIR/LIR, a query engine and an optimizer, but none of it is implemented.

### 3.12 Language-by-language summary of what each has that Romeo lacks

- **Python:** batteries-included stdlib, dynamic speed of development, huge ecosystem,
  REPL, packaging, C extensions, GUI/web/data libraries.
- **C/Clang:** native performance, complete control of memory/layout, universal FFI,
  decades of libraries, sanitizers and tooling.
- **C++:** templates, RAII, zero-cost abstractions, huge ecosystem, native codegen.
- **Rust:** ownership/borrowing without GC, full traits (associated types, dyn,
  generic impls), closures, iterators, pattern matching beyond Romeo's, modules,
  crates, cargo, clippy/rustfmt/rust-analyzer, async, FFI, safety plus native speed.
- **Go:** goroutines/channels, GC, interfaces/methods, modules, fast builds, strong
  stdlib, great tooling, cross-compilation, simplicity at scale.
- **Zig:** comptime metaprogramming, explicit allocators, C interop and `zig cc`,
  cross-compilation, build system, safety modes.
- **Julia:** multiple dispatch, JIT specialisation, rich numeric/array ecosystem,
  macros, REPL, GC.
- **Swift:** protocols/extensions, ARC, async/await and actors, SwiftUI/Apple
  ecosystem, ABI stability, native iOS/macOS targets.
- **Java/C#:** GC, rich OO type systems, huge stdlib and runtimes, JIT performance,
  mature tooling, enterprise/web/mobile ecosystems.
- **JavaScript/TypeScript:** ubiquity in browsers and servers, async event loop, huge
  package ecosystem, TypeScript's structural type system and tooling.
- **Haskell:** advanced type system (type classes, higher-kinded types), purity via
  types, lazy evaluation, strong correctness tools.
- **Blood:** pre-alpha research peer with ownership, structured concurrency,
  compile-time services, verification tooling and a batteries-included stdlib plan;
  not yet proven, and its compiler internals were not verifiable here.
- **WebAssembly (target):** a portable sandboxed binary format, not a language; Romeo
  uses its core subset and gets its validation/bounds model for free, but not its GC,
  threads, SIMD, exceptions or WASI yet.
- **LLVM/MLIR (infrastructure):** optimization pipelines and multi-level IR design;
  Romeo neither embeds nor calls them yet.

## 4. Where Romeo is relatively strong

1. **Tiny, dependency-free, readable compiler** (about 4,150 lines, no packages).
2. **Static generics + traits with bounds and no runtime dispatch**, all checked and
   tested, in a language this small.
3. **Effect-gated I/O** (`needs { Stdio }`) from the start, with transitive checking.
4. **No null, no implicit numeric coercion, exhaustive match, bounds-checked Wasm.**
5. **Machine-readable diagnostics** (`--json`) for tools and AI agents.
6. **Small Wasm output and fast compile time** for tiny programs (not benchmarked
   against other compilers).

## 5. Where Romeo is far behind (ordered by impact)

1. No memory reclamation or ownership model; programs leak memory.
2. No standard library or modules; cannot build real apps (web, server, GUI, data).
3. No concurrency.
4. No real capabilities/sandbox; `needs` covers only `Stdio`.
5. No optimizer, IR, CFG or ownership checker; no measured performance.
6. No native/WASI targets, no FFI/interop, no deployment story.
7. No tooling (formatter, linter, LSP, debugger, profiler, REPL, test runner, docs,
   package manager, templates).
8. No ecosystem, packages or community.
9. Type-system features common elsewhere: associated types, generic impls, trait
   objects, closures, tuples, string formatting, richer patterns, checked arithmetic.
10. No benchmark suite, fuzzing, formal verification or external audit.

## 6. Practical ranking (as of 0.5.0)

- **For real software today:** Rust, Go, Swift, C#, Java, TypeScript, Python, C/C++,
  Zig, Julia, Haskell, Blood (early) — all can build real applications; Romeo cannot.
- **As a language design/prototype:** Romeo is a clean teaching and research base.
  Its implemented set is roughly a subset of Rust's core (generics, traits, structs,
  enums, matching, mutability-by-reference) plus effect-gated `Stdio`, without Rust's
  ownership, libraries, tooling or backend.
- **Against Blood specifically:** Blood aims much higher (ownership, structured
  concurrency, verification, batteries-included stdlib) but is pre-alpha and its
  checks are unproven. Romeo is smaller, and every feature it claims is implemented
  and tested. Romeo does not yet match Blood's ambition or features.

## 7. What would move Romeo up fastest

Ordered by dependency, matching `docs/ROMEO_TARGET_ARCHITECTURE.md`:

1. Split the checker into owned stages and add error codes (no behavior change).
2. Add a typed MIR with a verifier, then ownership/memory reclamation and destruction.
3. Add `Option`/`Result`, string helpers and a minimal stdlib module system.
4. Extend effects to real capabilities (`Fs`, `Net`, `Clock`) checked at the host.
5. Run a reproducible benchmark suite against C, Rust, Go and Python on small tasks
   and publish real numbers.
6. Build the missing tooling (formatter, test runner, LSP) and WASI/native targets.
7. Only after these: concurrency, optimizer, packages, self-hosting.

Each step needs tests, docs and measured results before it is called done.
