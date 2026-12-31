# Romeo — Security Model (0.4)

This document states plainly **what Romeo guarantees at compile time, what it checks at
runtime, and what it does not protect against**. Nothing here is a claim of
"zero vulnerabilities"; it is a map of the current attack surface and the reasoning
behind it.

## 1. Trust model

```
   trusted at build time                     untrusted / verified
 ┌───────────────────────────┐        ┌──────────────────────────────┐
 │ lexer → parser → checker  │  AST   │ generated Wasm module         │
 │ → wasm emitter (all JS)   │───────►│ (validated by the Wasm engine)│
 └───────────────────────────┘        └──────────────┬───────────────┘
                                                      │ imports: env.*
                                                      ▼
                                         host (Node/Bun/browser, runner.js)
```

- The **compiler is trusted** (it is the tool you chose to run). A bug in the compiler
  can emit a wrong program. The compiler has no `eval`, no dynamic code execution, no
  network/file access, and no dependencies.
- The **generated Wasm is verified by the engine** before it runs. Romeo never emits
  bytes into a module without the Wasm validator accepting the module in tests
  (`WebAssembly.validate` is asserted for every example and every CLI build test).
- The **source program is untrusted with respect to memory**: it can only do what the
  type/effect system allows plus what the host imports provide. 0.3 (structs, enums,
  `match`) added no new host imports; 0.4 adds **six string imports** at indices 8–13
  (`str_cmp`, `str_contains`, `str_starts_with`, `str_ends_with`, `str_index_of`,
  `str_slice`). They are pure data operations over the module's own linear memory: they
  grant **no new authority** (no I/O, file, network, clock or randomness access) and
  cannot reach host state beyond the bytes the module already owns. All layout, field
  access, constructor, pattern-test and string-index code is generated Wasm.

## 2. Compile-time guarantees (for programs that pass `romeo check`)

| Property | Mechanism |
| --- | --- |
| Type safety | Every expression is typed; no implicit conversions; no `null`; no `any`; function arity and argument types are checked; `if` branches must agree. |
| Memory safety (no OOB, no UAF, no double free) | Romeo has no pointer type in source, no address-of, no raw memory ops, no free. Arrays are bounds-checked at runtime and the compiler emits every access. Nothing is ever freed, so use-after-free and double-free are unrepresentable. |
| No uninitialised values | Every `let` has an initialiser; array literals initialise every slot; `[e; N]` repeats an already-evaluated value. |
| No `undefined`/`null` dereference | The types contain no null-like value. |
| Effect discipline | Calling `print` (or any function with `needs { Stdio }`) requires the caller to declare `Stdio`; errors name the callee and the missing effect. Pure functions cannot perform I/O. |
| No silent numeric mixing | `i32` and `f64` never combine implicitly; conversions go through explicit, documented casts. |
| Exhaustive branching for `if` values | An `if` used as a value must have an `else`; both branches must produce a value of the same type. |
| Exhaustive `match` | Enum matches must cover every variant with an arm whose payload patterns are all `_`/bindings (or have a wildcard/binding arm); `bool` matches need both literals (or a wildcard/binding); other types need a wildcard/binding. The generated code tests tags before reading payload fields, and the checker guarantees some arm always runs, so an inactive variant's payload is never read. |
| Nominal struct/enum safety | Field names/types, constructor names/arity/payload types, field access/assignment and pattern types are checked exactly; field offsets and tags are compile-time constants; struct/enum values are heap pointers created only by compiler-emitted constructors. There is no way to forge a pointer, access a missing field, or read an absent payload. |
| Loop-control validity | `break`/`continue` are rejected outside loops by the checker (not by codegen). |
| Index type | Array indexes and string byte indexes must be `i32`; bounds are checked (array: against the static length; string: against the runtime length header; unsigned compare covers negative and too-large indexes). Assigning to `s[i]` is a compile error (`strings are immutable`). |
| String helper typing | `contains`/`starts_with`/`ends_with`/`index_of` require two `str`; `slice` requires `(str, i32, i32)`; arity and argument types are checked exactly, and the helpers are pure (no effect). |
| String ordering | `< <= > >=` on two `str` compares unsigned bytes; mixed `str`/numeric comparisons are compile errors. |
| `for-in` safety | The iterable must be an array `[T; N]`; the loop bound is the compile-time `N`, the body is void, and the loop variable is a fresh local copy, so a loop can never write outside the array or mutate via the loop variable. |
| Identifier hygiene | Duplicate functions, parameters, and consts, and redefinition of builtins are compile errors. |

Known soundness caveats at 0.4 (documented, tested where relevant):

- **Integer overflow wraps** (two's complement `i32`). This is defined behaviour, not
  memory unsafety, but it is a correctness hazard for numeric code; the stdlib will add
  `checked_*`/`saturating_*` operations.
- **Arrays, structs and enums alias.** `let b = a` shares storage; mutation through `b`
  (an array element, a struct field, or a struct reached through an enum payload) is
  visible through `a`. Safe, but data-race-free concurrency later must account for
  shared arrays/objects.
- **`match` exhaustiveness is syntactic and conservative.** It may require an extra
  wildcard/fallback arm for nested enum patterns, and it does not warn about
  unreachable arms. This rejects some valid programs but never accepts a match that can
  fall through (the checker rejects non-exhaustive matches and codegen ends with
  `unreachable` as a backstop).
- **Memory is never reclaimed** (see memory model). A program that allocates in a loop
  — including repeated `slice`, concatenation and `to_str` — can exhaust memory;
  allocator exhaustion traps (`unreachable`) rather than returning a null pointer. That
  is a denial-of-service risk for long-running programs fed untrusted input.
- **Strings are bytes, not validated Unicode.** `slice` may return a byte range that is
  not valid UTF-8 (for example cutting inside a multi-byte sequence). Comparisons and
  searches are bytewise and deterministic; `print_str`/`to_str` display invalid bytes as
  U+FFFD. No operation assumes valid UTF-8, so this is a data-fidelity caveat, not
  memory unsafety.
- **Host imports are trusted.** `print_*` and `*_to_str` run JS in the host with access
  to the host's environment. In the CLI the host prints to stdout; in the playground
  the host sets `textContent` (no HTML injection). A host that installs different
  imports chooses its own risk.
- **Stack exhaustion** from deep/unbounded recursion traps in the Wasm engine (no
  guaranteed tail calls yet).
- **Resource limits** other than memory (CPU, output size) are the host's
  responsibility; the playground has no explicit timeout (a user-written infinite loop
  freezes that tab's runner until the browser kills or reloads it — it does not block
  other tabs and the editor stays responsive in practice only as the JS thread allows).

## 3. Runtime checks

| Check | Where | On failure |
| --- | --- | --- |
| Array index in `[0, N)` | inline in the module (unsigned `i32.ge_u`) | calls `env.out_of_bounds(index, len)` (throws a host `Error` with a message), then `unreachable` |
| String byte index in `[0, len)` | inline in the module: length loaded from `[ptr]`, unsigned `i32.ge_u` | calls `env.out_of_bounds(index, len)`, then `unreachable` |
| `slice(s, start, end)` range | host `str_slice` checks `start >= 0 && end >= start && end <= len` **before** allocating anything | throws a JS `Error` `slice out of bounds: start S, end E, length L` |
| String helper reads (`str_cmp`, `contains`, `starts_with`, `ends_with`, `index_of`) | host reads `[len][bytes]` from the module's exported memory; every string header is written only by the compiler's literal pool, `__concat`, `slice` or `__alloc`-backed builders | no writable host state; missing substring returns `-1`/`0` |
| Struct field / enum payload access | compile-time constant offset into an object of the checked type; enum arms test the tag at offset 0 before loading payload fields | no runtime check needed; a failed pattern test simply moves to the next arm |
| Integer `/` or `%` by zero | Wasm `i32.div_s` / `i32.rem_s` | Wasm trap `divide by zero` |
| Allocation failure | `__alloc` when `memory.grow` returns −1 | `unreachable` trap |
| Deep recursion | Wasm engine stack | `Maximum call stack`-style `RuntimeError` |
| Host string read/write | `runner.js` reads header length then bytes from `exports.memory.buffer`; `slice` copies bytes before `__alloc` so a `memory.grow` cannot detach the source view | string headers are written only by compiler-emitted code paths, `__alloc` and validated `slice`; a corrupt header is not reachable from source |

`f64` operations follow IEEE-754 and do not trap (`1.0 / 0.0` is `Infinity`).
`f64 → i32` casts are **saturating** (`i32.trunc_sat_f64_s`): NaN → 0, +∞ and large
positive values → `i32::MAX`, −∞ and large negative → `i32::MIN`, never a trap.

## 4. What is explicitly NOT guaranteed

- No formal proof of type soundness, of the const evaluator equalling runtime
  arithmetic, or of any compiler pass. These are test-backed engineering properties
  (regression suite, differential const tests), not machine-checked proofs.
- No general lifetime or ownership analysis yet. Bounds checks always execute. The Wasm
  emitter reclaims temporary allocations only inside scalar-boundary functions; heap
  references that cross those boundaries use the non-reclaiming allocator.
- No `unsafe` blocks exist, so no FFI surface yet. When a C ABI / WASI / JS interop
  layer is added (Phase 10), `unsafe` boundaries, capability handles, and a review
  requirement will be added to this document first.
- No cryptographic code, no networking, no file system, no randomness, no untrusted
  input parsing in the language or stdlib at 0.4. The 0.4 string helpers are total over
  byte buffers except for the checked `slice` range; they add no authority. When
  `Fs`/`Net` arrive they will be effect-gated and documented here with their own threat
  models.
- No sandboxing *inside* a single Wasm instance beyond what the Wasm engine provides;
  the playground runs the module in the page's own realm, so a bug in the host runner
  or the browser's Wasm engine is outside Romeo's protection.
- Package manager / dependency supply chain does not exist yet; when it does, the
  security requirements are: content-addressed lockfile hashes, optional signatures,
  and reproducible builds (recorded in the roadmap).

## 5. Security-relevant invariants the test suite checks

1. Every example compiles to a module that passes `WebAssembly.validate`.
2. `romeo run` on a program with an out-of-bounds index or divide-by-zero exits with
   code 1 and a diagnostic on stderr; stdout keeps output printed before the failure.
3. Effect errors name the callee and the required `needs` clause; an effectful callee
   called from a function without the effect never reaches codegen.
4. Rejection tests cover: f64 `%`, mixed int/float arithmetic, `to_str` on wrong
   types, non-`bool` conditions, wrong argument counts/types, unknown variables and
   functions, missing return values, values returned from void functions, duplicate
   declarations, builtin redefinition, unknown effects, out-of-range integer literals;
   for 0.3: struct literals with missing/extra/duplicate/wrongly-typed fields, unknown
   types/fields, enum constructor arity/payload errors, struct/enum mix-ups, unknown
   enums/variants, field access/assignment errors, struct patterns, pattern type and
   arity mismatches, duplicate pattern bindings, and every non-exhaustive `match` case
   (enum variants, missing `bool` values, open scalar/struct/array types); for 0.4:
   non-`i32` string indexes, string index assignment, mixed string/number ordering,
   wrong helper arity/argument types, helper name redefinition, non-array `for-in`
   iterables, and value-producing `for-in` bodies.
5. Runtime tests cover: divide/modulo by zero trapping, f64 division by zero not
   trapping, short-circuit `&&`/`||` not trapping, saturating casts, bounds failure
   message and index sign handling, memory growth across 4 KiB string growth; for 0.3:
   field loads/stores with mixed-size aligned fields, arrays of structs, struct/enum
   aliasing through assignment/calls/fields/payloads, nested enum pattern matching and
   payload reads, and the verified `examples/shapes.romeo` output; for 0.4: string byte
   reads across `0..255` and byte `0`/`255`, string index and `slice` failures with
   exact messages, invalid UTF-8 display,
   bytewise ordering agreement between const folding and runtime, `for-in` element
   copies not writing back, nested/mutated loop variables, and the verified
   `examples/text.romeo` output.

## 6. Reporting and review

For now, security-relevant changes are reviewed by a separate pass over the diff with
this document open; there is no external audit and no bug bounty. Anyone using Romeo
for anything that matters should treat it as pre-1.0 experimental software and say so.
