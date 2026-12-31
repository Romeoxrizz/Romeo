# Romeo Target Compiler Architecture (design, version 0.5.0 baseline)

Status: **design document only.** It defines the target stages, contracts, invariants
and order of work. Nothing here is implemented unless a stage table says "exists" and
names the file that implements it. The current implemented compiler is described in
[`ROMEO_COMPILER_DESIGN.md`](ROMEO_COMPILER_DESIGN.md); the baseline audit is
[`ROMEO_AUDIT_0.5.md`](ROMEO_AUDIT_0.5.md).

## 0. Research basis and its limits

- Language sources in [`../knowledge/sources.json`](../knowledge/sources.json) cover
  Python/CPython, Rust, Go, Zig, Julia, Swift, LLVM, MLIR, Tree-sitter, WebAssembly,
  Clang and Blood.
- Blood: the knowledge base records its README and repository metadata from an earlier
  retrieval (MIT license, default branch `dev`; ownership without lifetime parameters,
  structured concurrency, compile-time services, incremental checks, `pkg/verify`).
  Direct fetch of `github.com/anomalyco/blood` failed in this session, so Blood's
  internal compiler directories named in the directive are treated as **reported
  layout**, not inspected facts.
- Ideas are adopted selectively: compile-time safety, small output and fast feedback
  fit Romeo; heavyweight runtimes, GC-by-default, JITs and large mandatory stdlibs do
  not fit the dependency-free core without measurements.

## 1. Permanent engineering invariants

1. Every stage has one owner module and one contract (input, output, invariants).
2. No analysis is duplicated. A later stage reads the result of the stage that owns it.
3. Every cache has explicit dependency keys, integrity checks and safe invalidation.
4. Every unsafe/FFI operation is explicit, marked, documented and checked at the
   boundary.
5. Every feature and bug fix ships with tests; unsafe claims need negative tests.
6. Every optimization pass has a semantics-preservation argument and tests that compare
   before/after behavior.
7. Every security claim maps to an enforcement mechanism; no claim without one.
8. Every target claim maps to an actual validation result on that target.
9. No fabricated tests, benchmarks, or "implemented" labels.
10. No destructive git operation, commit, push or publication without permission.
11. Compiler version stays `0.5.0` until the user asks to change it.

## 2. Target pipeline: stages, contracts, invariants

Status legend: **exists** (implemented and tested), **partial** (exists inside the
checker, to be split), **planned** (not implemented).

| # | Stage | Status | Owner module (current -> target) | Input -> Output | Invariants |
| --- | --- | --- | --- | --- | --- |
| A | Lexical analysis | exists | `src/lexer.js` | source text -> token array | Every token has line/col; no silent character skipping except whitespace/comments |
| B | Parsing | exists | `src/parser.js` | tokens -> raw AST | Parser never resolves names/types; errors carry position; one error per failed parse |
| C | Syntax tree construction | partial | `src/parser.js` -> `src/ast.js` | tokens -> AST nodes | AST is a tree with `kind`, `line`, `col`; node shapes documented in the spec |
| D | AST lowering | planned | `src/lower.js` | raw AST -> surface IR | Desugaring only (for-in, method-call syntax, compound assign); no type decisions |
| E | Module ingestion | planned | `src/modules.js` | files + module graph -> unit table | No cycles unless explicit re-exports; deterministic order |
| F | Name resolution | partial (inside checker) -> `src/resolve.js` | AST -> resolved names/symbol IDs | Every identifier resolves to one declaration or gets a diagnostic; unique symbol IDs |
| G | Visibility / access check | planned | `src/visibility.js` | resolved symbols -> checked accesses | Private by default; errors name both declaration and use |
| H | Type inference | partial (monomorphisation only, no inference variables) | `src/types.js` + `src/infer.js` | resolved AST -> typed expressions | No implicit conversions; every expression gets one type; inference only solves type arguments and expected-type holes |
| I | Generic instantiation | exists in checker -> `src/mono.js` | typed generics -> concrete instances | Cached by concrete type key; bounded (256); deterministic names |
| J | Trait resolution | exists in checker -> `src/traits.js` | impls + bounds -> resolved method calls | One candidate per call or an ambiguity error; signature equality exact; methods lower to direct calls |
| K | Effect checking | partial (`Stdio` only) -> `src/effects.js` | call graph + declared effects -> checked effects | Callee effects must be declared by caller; no hidden authority; capability checks at the boundary |
| L | Contract checking | planned | `src/contracts.js` | `requires`/`ensures`/`invariants` -> proof obligations or runtime assertions | Static proof and runtime assertion are different results and are labelled differently |
| M | Ownership checking | planned | `src/own.js` | typed MIR-like IR -> ownership facts + diagnostics | Reject use-after-move, double-free, conflicting borrows, dangling refs, leaks where decidable |
| N | Control-flow analysis | planned | `src/cfg.js` | AST/IR -> CFG blocks, edges, dominators, SSA | Every reachable block has a terminator; dominators computed by fixed point; unreachable blocks reported |
| O | Safety verification | planned | `src/verify.js` | CFG + facts -> obligations | Bounds/overflow/initialisation checks proven or kept as runtime checks; never silently dropped |
| P | Typed intermediate representation | planned | `src/ir/hir.js`, `mir.js` | checked AST -> HIR -> MIR (SSA) | Each IR has its own verifier; invalid IR cannot reach codegen |
| Q | Optimization | partial (checker const folding only) -> `src/opt/*.js` | MIR -> MIR | Each pass has a name, preconditions, tests; semantics preserved |
| R | Backend lowering | planned | `src/ir/lir.js` | MIR -> LIR | Machine-oriented ops, ABI and calling convention explicit |
| S | Code generation | exists (direct from AST) -> `src/wasm.js` | checked AST -> Wasm bytes | Valid Wasm; deterministic bytes for identical input; no hidden imports |
| T | Linking | planned (single module only) | `src/link.js` | module(s) + runtime -> artifact | Import indices stable; no unresolved imports; deterministic |
| U | Executable validation | partial (`WebAssembly.validate` in tests) -> `src/validate.js` | Wasm bytes -> report | Engine validation, import audit, size/memory report |

Cross-cutting owners (each has one module, never imported by `src/` compiler):

- `src/diag.js`: error codes, positions, suggestions, JSON shape (checker calls it, not
  the reverse).
- `src/query.js`: incremental query engine and content-addressed cache.
- `src/api.js`: the AI-native machine interface (§13 of the directive).
- `tools/*`: formatter, linter, LSP, test runner, bench, docs, security audit.

### Dependency graph (target)

```
source -> A lex -> B/C parse -> D lower -> E modules -> F resolve -> G visibility
       -> H infer -> I mono <-> J traits -> K effects -> L contracts
       -> N cfg -> M ownership -> O verify -> P HIR -> P MIR (SSA)
       -> Q optimize -> R LIR -> S codegen -> T link -> U validate -> artifact
                                                  ^
                   src/query.js caches per-definition results of F..U
                   src/diag.js is called by every stage; it calls nothing
```

`I` and `J` interact (a generic function body is checked per concrete type and method
calls resolve against impls). `N`/`M`/`O` may need one refinement when contracts need
control flow; keep the direction acyclic at module level.

## 3. Ownership and memory model (design; not implemented)

Goal: safe resource lifetime without a tracing GC by default, simple enough to learn
from one page of spec text and checkable at compile time.

Proposed Romeo-native model ("lexical ownership with inferred regions"):

- **Owned values** (`own T`) and **borrowed values** (`&T` shared, `&mut T` exclusive)
  for heap-owning types (future `String`, `Vec`, user types with a `Drop`-like
  destructor). Primitives are plain copy values and need no tracking.
- **No lifetime parameters in source.** Lifetimes are inferred from last-use points in
  the ownership CFG. A borrow must not outlive its owner; the checker computes that.
- **Moves** invalidate the source binding. `let b = a` moves if `a` is owned; copy
  types copy. Use after move is an error at the first invalid use. **Partial moves**
  invalidate only the moved field; the checker tracks fields separately.
- **Borrows** follow XOR: at most one `&mut` or any number of `&`, not both. Borrows
  are field-sensitive: borrowing `p.x` does not freeze `p.y`.
- **Reborrowing** `&*r` / `&mut *r` shortens the loan; **scoped references** are tied
  to the block that creates them.
- **Linear resources** (files, sockets, locks) cannot be copied; they must be consumed
  or destroyed exactly once, checked by definite-use analysis.
- **Destruction**: deterministic, reverse declaration order at scope end or after last
  use; invalid destruction order is an error. `unsafe` is the only escape hatch and
  must be a marked block with its own contract and tests.

Analysis engine:

1. Build CFG with definitions, uses, moves, borrows, mutations.
2. Fixed-point dataflow over resource states (`uninit`, `live`, `moved`, `borrowed`,
   `borrowed-mut`, `dropped`).
3. Compute escape paths and last-use points.
4. Emit diagnostics with the offending use and the conflicting borrow/move site.
5. Prove or reject; no runtime checks for ownership.

Testing requirement: positive and negative fixtures for every rule, plus a documented
list of what the checker deliberately rejects (conservative cases).

Runtime memory (aligned with the above): stack allocation for non-escaping values;
explicit heap only for owned/borrowed heap values; optional arena for phase-scoped
data; reference counting only where shared ownership is needed and justified; never as
the only mechanism. Instrumentation: allocation counters, heap stats, leak report on
request, peak memory. Nothing here exists at 0.5.0 (bump allocator only).

## 4. Typed effects and capabilities (design)

Current: `needs { Stdio }` only, checked transitively; not a runtime sandbox.

Target:

```
needs { Fs, Net, Clock, Rand, Proc, Env, Threads, Tasks, Unsafe, Ffi, Db, Device }
fails { IoError, NetworkError, ... }
```

- Effects are part of every function type; callers must declare what they use.
- Effect inference fills omitted annotations where possible, and the explicit
  declaration is still the contract at module boundaries.
- Capability values are the actual authority: `main` receives only the capabilities
  the host grants (for example a read-only directory handle). Declaring `Fs` does not
  create a capability. The host checks at the boundary.
- Tests substitute capabilities (fake clock, in-memory fs) without changing program
  text.
- `Unsafe`/`Ffi` are explicit and require marked boundaries; no ambient authority.

## 5. Advanced type system plan (gaps from 0.5.0)

Ordered by dependency:

1. Associated types and generic traits/impls (needed before generic collections).
2. `Option`/`Result` and `?` (stdlib or built-in enums, typed errors via `fails`).
3. Function types and effect-aware function types; closures only when non-escaping
   by default (needs ownership).
4. Type-level integers already exist via `const` array lengths; extend to validated
   values/refinement contracts only if measurable benefit is shown.
5. Compile-time evaluation (`comptime`) for safe derivation and constants; no textual
   macros.
6. Higher-ranked types/dependent-inspired refinement: investigate only with a concrete
   use case and a cost estimate.

## 6. Control flow, verification and contracts (design)

- CFG representation: basic blocks, branches, loops, dominators/post-dominators, SSA
  with phi nodes, cleanup edges, exceptional exits, task boundaries.
- Analyses: reachability/unreachable code, definite initialisation, optional-state
  tracking, integer overflow conditions, bounds safety, resource lifecycle, effect
  propagation, ownership correctness.
- Contracts: `requires` (preconditions), `ensures` (postconditions), `invariants`
  (loop/type invariants). Each obligation has a status: `proved-static`,
  `checked-runtime`, `unverified` (with warning). A runtime assertion is never
  reported as a proof. SMT-based checking is optional and behind an explicit tool
  flag; no solver dependency in the core compiler.

## 7. Multi-level IR (design)

- **HIR**: typed, semantics-preserving language-level IR (generics resolved to
  instances, traits resolved to direct calls, effects attached).
- **MIR**: SSA-based CFG with explicit memory operations, data layout and
  specialisation; ownership and CFG analyses run here.
- **LIR**: machine-oriented ops, calling conventions, ABI, platform ops; target of
  instruction selection and register allocation.
- Each IR has a verifier that runs before the next stage and rejects malformed IR.
- Serialisation (JSON or binary) for caching, tooling and tests. Wasm remains the only
  verified target initially; native targets come after a stable MIR and LIR.
- MLIR/LLVM are studied for dialect/verifier ideas, not embedded.

## 8. Incremental compilation (design)

- Definition identity: module path + item name + kind + a content digest of the
  declaration and its dependencies.
- Query engine: each query (parse, resolve, type-of, check-fn, ownership-fn, codegen)
  records the keys it read. A changed definition invalidates only queries whose key
  set includes it.
- Cache: persistent, content-addressed, with a manifest recording compiler version, IR
  format version and hash algorithm. Integrity hash checked on read. A cache directory
  from an untrusted repository is never trusted: validate format, reject unknown
  versions, never execute cached artifacts without re-validation.
- Parallel independent queries (per function) once the pipeline is split.
- Affected-test discovery from the same query graph.
- No incremental engine exists at 0.5.0.

## 9. Optimisation passes (design, each independently testable)

Passes with preconditions and tests: constant propagation/folding across statements,
dead-code elimination, dead-store elimination, inlining, devirtualisation (mostly
static already), monomorphisation (exists in checker), specialisation, loop-invariant
code motion, loop transformations, escape analysis, scalar replacement, memory-layout
optimisation, register allocation (LIR), instruction selection, SIMD vectorisation,
LTO, PGO. Order: correctness-first (constant folding/DCE), then evidence-driven based
on measured workloads. Optimizations must never remove a safety check unless proven
unnecessary, and must keep diagnostics/source positions accurate.

## 10. Structured concurrency (design)

Scoped task groups that cannot outlive the parent scope; cancellation propagated at
scope exit; deterministic tests and model-checking of small state machines; channels,
message passing, mutexes, atomics; ownership rules forbid shared mutable state without
synchronization. Requires the ownership/memory model first. Not implemented at 0.5.0.

## 11. Security architecture (layers)

1. Compiler safety: types, ownership, bounds, overflow policy, definite init, effects.
2. Runtime safety: validated Wasm, resource limits, safe host boundary.
3. Capability security: explicit permissions for fs/net/process/device; restricted
   dependency permissions.
4. Build security: reproducible builds, pinned dependencies, integrity hashes, signed
   artifacts, isolated build scripts, cache integrity.
5. Application security: safe serialization, validated input, secure defaults, safe
   database APIs, vetted crypto (never hand-rolled; explicitly audited or clearly
   labelled unaudited).
6. Verification: fuzzing, static analysis, property tests, model checking, security
   regression tests, independent audits.

Explicit statement: **no secret keyword, hidden syntax, obfuscation or compiler trick
makes a program unhackable.** Security comes from the layers above, enforced and
tested. Current 0.5.0 has layer 1 partially (types, traits, bounds checks, one effect)
and layer 2 partially (Wasm validation, bounds checks, host imports).

## 12. AI-native compiler interface (design)

Machine-readable API surface (CLI `--json` plus module API):

- `romeo inspect --json <file>`: project graph, declarations, types, signatures,
  effects, traits/impls.
- `romeo check --json`: already exists; add error `code`, `suggestion`, `related`
  positions later.
- `romeo ir --json`: HIR/MIR dump when IR exists.
- `romeo deps --json`, `romeo plan --json`, `romeo test --plan --json`,
  `romeo audit --json`, `romeo bench --json`, `romeo doc --json`.
- Refactoring/rename APIs operate on resolved symbol IDs, never on text regexes.
- Generated code goes through the same compile/check path; there is no bypass flag.

Workflow: inspect -> plan -> generate -> compile -> structured errors -> fix ->
verify types/ownership/effects -> test -> audit -> benchmark -> build -> deploy
metadata.

## 13. Self-hosting plan (future)

Stage 0: current JavaScript compiler (authoritative until proven).
Stage 1: compiler written in Romeo, first able to compile a small bootstrap subset;
Stage 2: Stage 1 compiles Stage 1 source; compare Stage 1 and Stage 2 outputs and
check reproducibility. The JavaScript compiler stays until Stage 2 matches diagnostics
and output on a test corpus. Nothing of this exists at 0.5.0.

## 14. Tooling and deployment status matrix

| Area | 0.5.0 reality |
| --- | --- |
| CLI | `run`, `build`, `check`, `version`, `--json` |
| Playground | Browser samples (not visually verified in 0.5) |
| Formatter/linter/LSP/debugger/profiler/REPL/doc generator/test runner/bench/audit/templates/package manager | none |
| Verified targets | Wasm core in Node (tests), browser playground (0.4 verified) |
| Claimed but untested targets (Linux/Windows/macOS native, x86-64, ARM64, WASI, mobile, embedded, cloud) | not supported, no claims |

## 15. Dependency-ordered work plan with acceptance criteria

1. **Architecture split + invariants (next).** Extract names/types/traits/effects/diag
   modules from `src/checker.js` with no behavior change; all 321 tests stay green;
   add a pipeline-stage map and error codes. Evidence: diff + tests + docs.
2. **Traits polish.** Associated types/generic impls only after a concrete stdlib need
   (e.g. `Iterator<T>`); keep static dispatch.
3. **Typed IR.** Add `src/ir/` HIR -> MIR with verifier; Wasm emitter consumes MIR;
   emit identical runtime behavior on all existing tests; add IR verification tests.
4. **Ownership/memory.** Implement ownership CFG + checker per §3; add borrow/move
   tests; introduce a real allocator and destruction.
5. **CFG + safety verification.** Definite init, unreachable code, bounds-check
   obligations, contracts with labelled proof/assertion status.
6. **Effects + capabilities.** `Fs`, `Net`, `Clock`, etc., capability values checked at
   the host boundary, test substitution.
7. **Incremental query engine.** Content-addressed cache with integrity checks and
   invalidation tests; measure rebuild time.
8. **Optimiser passes.** Start with DCE + constant propagation on MIR; each pass
   tested and measured.
9. **Standard library.** `Option`/`Result`, string helpers, math, collections on top of
   ownership/effects.
10. **Structured concurrency.** Scoped tasks, cancellation, channels; deterministic
    tests.
11. **Native backend.** LIR -> x86-64/ARM64 via an explicit target layer; WASI first.
12. **Security infrastructure.** Fuzzing, audit command, reproducible builds, cache
    integrity, capability tests.
13. **AI interface.** `inspect`, IR/deps/plan JSON, structured diagnostics with codes.
14. **Self-hosting.** Stage 1/2 comparison.
15. **Packaging/deployment.** Lockfile, registry, templates, container/Wasm artifacts.

Each step: design -> implement -> tests -> benchmark (if performance-related) -> audit
-> document -> validate compatibility. Version remains 0.5.0 unless changed on request.
