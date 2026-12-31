# Romeo — Architecture, Audit, and Design Decisions

Status: started at **0.2** and describes the implemented **1.0.0** compiler; older
sections retain their historical 0.1–0.5 snapshots, while current stage and
optimization contracts are in `ROMEO_COMPILER_STAGES.md`. This document describes
0.1 as audited, the 0.2, 0.3,
0.4 and 0.5 designs, and the target architecture that later milestones grow into.

**0.5 generics in one paragraph.** `parser.js` accepts optional `<T, ...>` type
parameters on `fn`. `checker.js` collects generic declarations as `genericTemplates`
(validating parameter names and usage) instead of concrete signatures. On a call the
checker unifies each declared parameter type against the actual argument type
(`unifyRaw`), binds type parameters, and `instantiateGeneric` clones the template body,
substitutes the concrete types, registers the instance under `name<types>`, checks it
like any other function (types and effects), and records it in `instances`. Templates
are not emitted; `index.js` appends `instances` to the concrete function list passed to
`wasm.js`, so each instance is one ordinary Wasm function and string-literal pooling
covers instance bodies automatically. Generic data types follow the same idea in the
type layer: `genericTypes` holds `struct`/`enum` templates, `resolveTypeWith` resolves
`Name<Args>` (substituting the current type-parameter bindings) and `instantiateType`
caches one concrete shell per distinct name such as `Option<i32>` — registered before
layout so recursive generic types resolve to the same shell — then lays out fields and
variants with the template's bindings. Expressions use these concrete shells exactly
like non-generic types. Expected-type hints (optional third argument of `checkExpr`)
flow into struct literals and enum constructors so type parameters missing from a
payload (`Option::None`, `Result::Err`) can be inferred from the annotation, return
type, field, array element or branch; explicit `Name::<...>::Variant` syntax covers
cases with no context.

---

## 1. Audit of the 0.1 baseline

Measured on 2026-12-30, before any 0.2 change:

| Item | Value |
| --- | --- |
| Compiler + CLI source | 1,412 lines in 8 ES modules (`src/`), zero dependencies |
| Tests | 77, all passing (`node --test test/`), plus playground checks via CDP |
| Examples | 8 programs, 147 lines total |
| Wasm output | 484–785 bytes per example; `fib` 507 B, `hello` 484 B |
| Syntax | `fn`, `let`, `if`/`else`, `while`, `return`, `needs {}`, `//` comments |
| Types | `i32`, `f64`, `bool`, `str` (primitives represented as plain strings) |
| Builtins | `print`, `len`, `to_str` |
| Effects | `Stdio` only; single rule: callers must declare effects they use |
| Memory | one linear memory, bump allocator (`__alloc`), strings `[len][bytes]`, nothing freed |
| Targets | WebAssembly only, run by Node/Bun/browser host (`src/runner.js`) |
| Tooling | CLI `run/build/check/version`, browser playground, static server |

### What 0.1 does well

- **Small, readable pipeline.** Each stage is one file with one job; a newcomer can follow
  `source → tokens → AST → typed AST → bytes` in an evening.
- **A single, explicit host boundary.** Seven `env.*` imports, one memory, one allocator.
  No hidden runtime.
- **Real diagnostics.** Errors carry `line:col`, effect errors say exactly which function
  to fix, and several type errors are tested verbatim.
- **Deterministic codegen.** Wasm emission is deterministic for the same checked AST.
  The current arithmetic folder is compared against its disabled baseline in
  `test/folding.test.js`; this is differential codegen testing, not an interpreter.

### Architectural limitations found (the gap analysis)

Ordered by how much they block real programs:

1. **No data structures.** No arrays, structs, enums, tuples. A program can only hold
   scalar bindings and strings. Everything interesting (tables, game state, parsing)
   is impossible.
2. **Types are strings.** `checker.js` and `wasm.js` compare `t === 'f64'` and look up
   `PRINT_IMPORT[arg.type]`. Composite types need a structured representation with
   `typeName`, structural equality, and a slot-size function.
3. **No casts.** `i32` and `f64` never mix and there is no sanctioned way to convert,
   so averages and unit ratios cannot be computed.
4. **Loop ergonomics.** Only `while`; no `for`, no `break`/`continue`, no compound
   assignment (`n = n + 1` only). Every helper has to hand-roll a counter.
5. **No compile-time constants / folding.** Array lengths and fixed limits cannot be
   named once; there is no optimisation pass; the only constant folding is none.
6. **No name resolution pass separate from typing.** The checker walks scopes while
   type-checking; this works at 0.2 scale but makes tools (formatter, LSP) and
   multi-module builds harder later.
7. **No modules or stdlib.** One file per program, three builtins. The first
   non-Stdio capability (`Fs`) and a real stdlib arrive with module support.
8. **No memory reclamation; arrays will be references.** The bump allocator never
   frees; aliasing becomes observable once mutable arrays exist. This is sound
   (no use-after-free is possible when nothing is freed) but leaks by design.
9. **Wasm-only, host-import-only I/O.** No WASI, no native target, no source maps;
   Wasm stack traces point at wasm offsets, not Romeo lines.
10. **Error recovery is minimal.** One parser error stops compilation; one type error
    per site (the checker does collect multiple errors per program, which 0.1 tests
    already rely on).
11. **Incremental compilation does not exist.** `compile(source)` recompiles everything
    each time. The playground shows ~1–7 ms for examples; there is no cache.
12. **High-risk surface for future leaks:** `__alloc` returns uninitialised memory;
    array construction must initialise every slot before any read (done by codegen
    from literals/repetition, no `uninit` API is exposed to source).

### Anti-goals confirmed by the audit

- Do **not** rewrite the hand-written Wasm encoder into LLVM now: at ~1 KB modules the
  encoder is a strength (no toolchain, instant `check`). LLVM comes after the core
  language and an IR exist (Phase 4/11).
- Do **not** add a GC to support one feature; arrays do not need one (see below).
- Do **not** introduce an IR *just* for 0.2; introduce it together with the first
  optimisation pass so it earns its keep.

---

## 2. Target architecture (where this is going)

```
 .romeo source
      │
      ▼
 [ lexer ] ──► tokens ──► [ parser ] ──► AST (per file)
      │                      │
      │                      ├──► [ const evaluator ] ──► constant table
      │                      ▼
      │            [ resolver + checker ] ──► typed AST + symbol/effect info
      │                      │                      │
      │                      │                      └──► [ diagnostics ] (human + JSON)
      │                      ▼
      │            [ IR / lowering ] (planned: with first optimisation pass)
      │                      │
      │                      ├──► interpreter/reference evaluator (for differential tests)
      │                      ▼
      │            [ Wasm backend ] ──► .wasm ──► [ host runtime: CLI / playground ]
      │
      └──► incremental cache (planned: content hashes per function → typed AST + code)
```

Phase mapping (see `ROADMAP.md`): 0.1 built the left column end-to-end; 0.2 added
constants, fixed arrays, casts and control flow; 0.3 added nominal structs, enums with
payloads and exhaustive `match`; 0.4 adds byte-based strings, `for x in array`, and a
separate research knowledge base (`knowledge/`, `tools/kb.mjs`) that the compiler never
imports. Generics, modules/stdlib, a real memory story, then IR + optimisations are
still ahead.

### 2.1 Compiler pipeline (0.4, as implemented)

| Stage | File | Input → Output | Notes |
| --- | --- | --- | --- |
| Lexing | `src/lexer.js` | text → tokens `{type, value, line, col}` | no regexes; two/three-char operator table (`::`, `=>`, `.`) |
| Parsing | `src/parser.js` | tokens → `{consts, fns, structs, enums}` AST | recursive descent; block tail expression; typed `let`; struct literals, enum ctors, `match`; `for i in a..b` vs `for x in arr` disambiguated by the token after the header expression (`{` = element iteration); `s[i] = v` parses as index assignment so the checker can reject it clearly |
| Type collection / layout | `src/checker.js` | type decls → `Map<name, typeShell>` | pass -1 collects names (forward/recursive refs); layout runs after consts so array field lengths can use consts |
| Const eval | `src/checker.js` | const ASTs → `Map<name, {value,type}>` | only earlier consts; arithmetic/logic/`len`; string ordering folded with `compareBytes` (unsigned UTF-8 bytes) matching runtime `str_cmp`; no `to_str`; scalar types only |
| Checking | `src/checker.js` | AST → annotated AST | signatures first, then bodies; effects; `resolveType`; field/constructor/pattern typing; match exhaustiveness; string index/order/helper checks; `for-in` array and void-body checks |
| Codegen | `src/wasm.js` | annotated AST → bytes | hand-written Wasm encoder + runtime helpers; `emitStringByte`, `forEach` loop, string ordering via `str_cmp`, helper calls |
| Host | `src/runner.js` | bytes → output | 14 imports now (`env.*`), string/array memory bridge + byte compare/search/slice helpers |
| CLI | `src/cli.js` | argv → run/build/check | no options beyond `--fn`, `-o` |
| Playground | `playground/*` | browser UI over `compile` + `run` | same modules, no bundling |

### 2.2 Type representation

0.1 used bare strings. 0.2 introduces **structured types** while keeping primitives as
strings for minimal churn:

```
Type := 'i32' | 'f64' | 'bool' | 'str' | 'void' | 'error'
      | { kind: 'array', elem: Type, len: number }
      | { kind: 'struct', name, fields: [{name, type, offset}], fieldMap, size, def }
      | { kind: 'enum', name, variants: [{name, fields, offsets, tag}], variantMap, size, def }
```

Helpers (in `src/checker.js`):

- `typeName(t)` — `"[i32; 4]"`, nested `"[[f64; 2]; 3]"`, or the declared name of a
  struct/enum.
- `sameType(a, b)` / `compatible(a, b)` — arrays compare structurally; structs and
  enums compare **nominally** by kind + name; `'error'` unifies with anything to stop
  cascades.
- `wasmValtype(t)` — `f64 → 0x7c`, everything else (i32, bool, str, array, struct
  pointer, enum pointer) → `0x7f`.
  **Strings and arrays are Wasm `i32` pointers**; that is why every array element slot
  is either 4 bytes (i32/bool/str/array) or 8 bytes (f64), given by `slotSize(t)`.

Array type syntax carries its length as an integer literal or a `const` name, resolved
by the checker against the constant table. Unresolved types never reach codegen.

### 2.3 Array representation (0.2)

- A value of type `[T; N]` is an `i32` pointer to `N` consecutive slots in linear
  memory. Slot size is `slotSize(T)` (4 or 8 bytes, naturally aligned). A struct or
  enum element occupies a **4-byte pointer slot**; `[Point; 2]` is an array of two
  pointers, so `[p; 2]` aliases the same object twice while `[Point { ... }; 2]`
  evaluates the literal once.
- `[e1, …, eN]` allocates `N * slotSize(T)` bytes with `__alloc` and stores each
  element. `[e; N]` evaluates `e` once and stores it N times (like Rust's `[e; N]`).
  The compiler is the only code that writes array memory; source cannot read
  uninitialised slots because it cannot construct an array without initialising every
  slot.
- `a[i]` (read) and `a[i] = v` (write) are bounds-checked: one unsigned compare
  (`i >=u N`) covers both `i < 0` and `i >= N`; on failure the module calls the imported
  `env.out_of_bounds(index, len)` which throws a normal JavaScript `Error` in the host
  (`index out of bounds: the length is 4 but the index is 7`), then executes
  `unreachable` so Wasm validation/execution can never continue.
- Arrays are **reference values**: assigning or passing an array copies the pointer.
  `a = b` makes both names refer to the same array (like Java/JS arrays, unlike Rust
  `Vec`). Mutation through any alias is visible through all aliases. This is memory-safe
  (bounds checked; memory never freed) but has no ownership/immutability protection yet;
  it is documented in `ROMEO_SPEC.md` and listed in the roadmap.
- No `==`/`!=` on arrays in 0.2 (comparing references would surprise; element-wise
  equality comes with the stdlib and a trait-like mechanism).
- Arrays are allocated at the point the literal is evaluated: an array literal inside a
  loop allocates on every iteration. Documented; escape/loop-invariant analysis is a
  later optimisation.
- No array slicing/copying builtins in 0.2; `len(a)` is a compile-time constant for
  arrays.

### 2.4 Constant evaluation and folding (0.2)

- `const NAME [: Type] = expr` at top level, in source order. A const may use literals,
  earlier consts, unary `-`/`!`, binary arithmetic/comparison/logic/`+` on strings,
  `len(str)`, and `as` casts.
- Types are computed with the same rules as runtime expressions; i32 arithmetic wraps
  to 32 bits exactly like Wasm `i32.add`; i32 `/` or `%` by zero is a compile error in
  a const (no trap can happen at compile time). f64 follows IEEE-754 (`1.0 / 0.0` is
  `Infinity`, same as runtime).
- `to_str` is rejected in const expressions because its result is host-formatted and
  must not be baked into cached output by the compiler.
- References to a const compile to the literal value (AST literal substitution); no
  storage exists for consts. This is constant folding at the source level, and it is
  tested against the runtime evaluator (each const expression is also evaluated at
  runtime by a differential test, see §6).
- Array lengths in types and repetition counts are const-evaluated integers; a
  non-constant or non-i32 or negative length is a compile error with the source
  position.

### 2.5 Control flow lowering (0.2)

- `while cond { body }` → `block { loop { cond; eqz; br_if 1; body; br 0 } }`.
- `for i in a..b { body }` (exclusive) and `for i in a..=b { body }` (inclusive) are a
  **native AST node** (`kind: 'for'`), checked by the checker and lowered by codegen — not
  desugared in the parser. Codegen produces:
  `let i = a; let end = b; block $exit { loop $head { if !(i < end) br $exit;
  block $cont { body }; i += 1; br $head } }` (with `<=` for `..=`). Evaluation order is
  `a`, then `b`, each exactly once, then the body. `a`/`b` must be `i32`; `i` and `end`
  are hidden locals not visible to source; the loop variable is bound in a scope pushed
  around the loop and pops afterwards, so it may shadow an outer name. `for i in arr` is
  not in 0.2.
- `break` / `continue` are statements. The Emitter tracks the number of open block-like
  constructs (`depth`) and a stack of loop contexts `{ breakLabel, continueLabel }` using
  **absolute label ids** (the depth at which the block was opened); `relDepth(label)` turns
  an id into the relative immediate a `br`/`br_if` needs at the current point. For `for`,
  `continueLabel` is the dedicated `$cont` block so `continue` still runs the step
  (`i += 1; br $head`); for `while` it is the loop header. Both are rejected by the
  checker outside a loop (`loopDepth`). (A `while`/`for` body that produces a value stays
  an error, as in 0.1.)
- Compound assignment `x += e` stays a single assignment statement in the AST (no rewrite
  into `x = x + e`): the checker validates it with the same operand rules as the binary
  operator (`+=` allows i32/f64/str, `-= *= /=` allow i32/f64, `%=` i32 only) and codegen
  loads the local, evaluates `e` once, applies the opcode and stores back. The left side
  must be a declared variable; array elements are not compound targets in 0.2 (write
  `a[i] = a[i] + 1`); the parser rejects `a[i] += e` with a hint.

### 2.6 Casts (0.2)

- `e as T` at postfix precedence: `x as f64`, `x as i32`, `x as i32 as f64`, etc.
- Allowed: `i32 → f64` (exact for all i32), `f64 → i32` (**saturating**, Wasm opcode
  `i32.trunc_sat_f64_s`: NaN→0, large values clamp, never traps), identity casts
  (`T as T`) are accepted and emit nothing. All other pairs are compile errors.
- Explicit only. There is no implicit conversion anywhere.

### 2.7 Effects (unchanged rule, wider grammar use)

`needs { A, B }` already parses a list; the checker knows `Stdio`. A call to an
effectful function requires the caller to declare the same effect. 0.2 and 0.3 add no
new effects; `Fs` arrives with the I/O milestone and a `romeo run` host sandbox
decision.

### 2.8 Structs, enums, and `match` (0.3)

- **Nominal types in one namespace.** `struct` and `enum` declarations share the
  top-level namespace with functions, constants and builtins. Pass -1 of `check`
  registers a *shell* for every type name before anything else, so declarations may
  appear after their uses and may refer to themselves or each other (recursive types
  are well-defined because values are pointers). A later pass fills each shell's fields
  or variants once constants are known (array field lengths may be `const`s);
  duplicate type/field/variant names, unknown field/payload types, empty enums, and
  objects larger than 2 GiB are compile errors.
- **Layout.** A struct stores fields in declaration order, each aligned to
  `slotSize(fieldType)` (4 or 8); total size is `max(8, alignUp(end, 8))` so every
  object is 8-byte aligned and has a distinct address (even an empty struct). An enum
  stores a 4-byte tag at offset 0 (the variant's declaration index) and that variant's
  payload fields from offset 8, aligned like struct fields; total size is the maximum
  over variants, rounded up to 8, minimum 8. Offsets live on the type objects and are
  copied onto AST annotations (`item.field`, `e.field`, `variant.fields`).
- **Construction.** `P { y: 2.0, x: 1 }` evaluates field values left to right in
  **source order** (not declaration order), allocates `size` bytes with `__alloc`, and
  stores each value at its constant offset. `E::V(a, b)` evaluates arguments left to
  right, allocates, stores the tag and the payload; a unit constructor allocates an
  8-byte block storing tag 0. Every field of a struct and the active payload of an enum
  is written by the constructor, so no source-visible read can observe uninitialised
  memory.
- **Reference semantics.** Struct and enum values are `i32` heap pointers, uniform with
  arrays and strings: assignment, parameter passing, returning, storing in arrays/struct
  fields/enum payloads, and repetition `[p; N]` copy the pointer, not the object.
  Mutation through one alias is visible through all. There is no copy constructor and no
  equality/ordering/printing for structs/enums in 0.4 (explicit compile errors); a user
  writes field comparisons or a `match`-based formatter. No object is ever freed.
- **Field access/assignment.** `e.field` checks that `e` is a struct with that field
  and resolves the offset; codegen loads from the pointer at that offset.
  `p.x = v` (including nested `l.end.x = v`) is a distinct `fieldAssign` statement: the
  left-hand field chain is resolved at compile time and the store uses the same offset.
  Compound assignment to a field is rejected by the parser with a rewrite hint.
- **`match`.** The scrutinee is evaluated once into a temporary local. Arms are tried
  in source order (unreachable arms are allowed and not diagnosed). Each arm opens a
  block that falls through to the next arm when its pattern test fails; the arm body
  pushes its own scope for pattern bindings, emits its value, and branches to the match
  exit. The wasm block type of the match is the common arm type (or void). Pattern
  tests are: nothing for `_`/binding (bindings allocate an arm-scoped local);
  `i32.eq` / `i32.eqz` for int/bool; `f64.eq` + `eqz` for floats; `__eq` for strings;
  for `E::V(a, b)` a tag load+compare followed by recursive tests of payload fields
  loaded from their offsets. The checker guarantees exhaustiveness, so after the last
  arm the emitter appends `unreachable`.
- **Exhaustiveness (syntactic, simple).** A top-level wildcard/binding covers any type.
  A `bool` needs both literal arms. An enum needs each variant covered by an arm whose
  `E::Variant(...)` arity matches and whose subpatterns are all irrefutable (`_` or a
  binding) — nested enum patterns and literals are refutable and do not count as
  covering — unless a top-level wildcard/binding is present. Every other scrutinee type
  needs a wildcard/binding arm. The checker reports missing variants/values; several
  refutable payload arms never combine into coverage. This is deliberately simpler
  than a pattern-matrix usefulness algorithm; tests pin the exact rule.
- **Header ambiguity.** Because `IDENT '{'` could start a struct literal or a block,
  the parser carries a `noStructLiteral` flag while parsing `if`/`while`/`for` headers
  and the `match` scrutinee. Parentheses, call arguments, array literals, blocks and
  arm bodies reset the flag, so `if (P { x: 3 }).x == 3 { ... }` works while
  `if p.x == 2 { ... }` is not misread. In 0.4 the same flag covers the `for-in`
  header expression; the token after that expression decides between a range (`..`/
  `..=`), an element loop (`{`), or the parse error `expected '..', '..=' or '{' after
  the for-in expression, found ...`.

### 2.9 Byte strings and array iteration (0.4)

- **Byte strings (K-001).** A `str` is unchanged at runtime: an `i32` pointer to
  `[len:i32 LE][bytes]`. 0.4 adds operations over those bytes and nothing else:
  - `s[i]` is represented in the AST as an ordinary `index` node whose target has type
    `str`; the checker requires an `i32` index and types the result as `i32`, and
    `indexAssign` with a `str` target is rejected with `cannot assign to a string index:
    strings are immutable`. Codegen's `emitStringByte` evaluates the target then the
    index once each into locals, loads the length from the header, does one unsigned
    check (`idx >=u len` → `out_of_bounds(idx, len)` then `unreachable`), and emits
    `i32.load8_u` at `ptr + 4 + idx`. The byte is therefore always `0..255`.
  - Ordering `< <= > >=` accepts two `str` operands as well as two `i32`/`f64`. At
    runtime codegen calls host import `str_cmp(a, b)` (returns -1/0/1) and applies the
    same `i32` comparison operator to its result against 0. In `const` expressions
    `evalConstBinary` uses `compareBytes`, an independent JavaScript implementation of
    unsigned lexicographic byte order; the differential const/runtime suite pins them to
    each other, including non-ASCII text, prefixes, empty strings and embedded NULs.
  - `contains`, `starts_with`, `ends_with`, `index_of` and `slice` are pure builtins
    recognised by name in the checker (exact arity and argument types, no effect) and
    emitted as direct calls to host imports 9–13. Arguments are evaluated left to right.
    The host reads module memory, treats strings as raw byte arrays, returns `1`/`0`
    for booleans and `-1` for a missing substring. `str_slice` validates
    `start >= 0 && end >= start && end <= len` before doing anything, throws a normal JS
    `Error` on failure, and otherwise copies the selected bytes with
    `hay.slice(start, end)` **before** calling the exported `__alloc` (a grow can detach
    the previous memory view) and writes `[len][bytes]`. The function result is the new
    pointer.
  - Equality `==`/`!=` is unchanged (`__eq` helper); `+` is unchanged (`__concat`).
    None of the 0.4 string operations assumes UTF-8, normalises text, or allocates
    except `slice` (valid calls) and operations that already allocated (`+`, `to_str`).
    `to_str` continues to format floats with JavaScript's `String(n)`.
- **`for x in array` (K-002).** `parseFor` emits `{ kind: 'forEach', varName, iterable,
  body }` when the token after the header expression is `{`; otherwise it parses the
  existing counted-range form. The checker evaluates the iterable's type, requires an
  array `[T; N]` (`for-in loop needs an array, found X`), binds `x: T` in a loop scope,
  and checks that the body is void (`a for-in body must not produce a value (found X)`).
  No new AST node is introduced for `x`: the loop variable is an ordinary local lookup
  bound to the element local while the body is emitted.
- **`forEach` codegen.** Three hidden locals: array pointer, `i32` counter, and an
  element local of the element's Wasm type. The iterable is emitted once and stored in
  the pointer local; the counter starts at 0. The loop is
  `block exit { loop head { i >=u N → br exit; block cont { elem = load(ptr + i*stride);
  body }; i += 1; br head } }`. `N` is the array type's compile-time length, so the
  load never needs a bounds check; `break` targets the exit block and `continue` targets
  the continue block, so `continue` skips the rest of the body but still advances `i`.
  The element local is overwritten at the top of each iteration; assigning to `x` writes
  only that local, never the array. Pushing a loop scope around the body makes `x`
  shadowable and invisible after the loop, matching counted `for`.
- **Process (K-003).** The knowledge base is deliberately outside `src/`: `tools/kb.mjs`
  is a Node-only CLI/library over `knowledge/*.json`, and neither the compiler nor the
  host imports it. It records sources (URLs, repos, branches, licenses with evidence,
  verification metadata, 12-topic findings), decisions (`implemented`/`future`/
  `experimental`/`rejected`), evidence paths, and KB versions independently of compiler
  versions. Validation enforces schemas, IDs, dates, https URLs, non-empty license and
  license evidence, topic coverage, source references, existing evidence paths, that only
  implemented decisions carry `implementedIn`/`evidence`, and that `K-001`–`K-003` are
  implemented in this release.

---

## 3. WebAssembly module layout (ABI, 0.2–0.4; imports 8–13 added in 0.4)

```
imports (module "env"), indices 0..13 (append-only; 8..13 new in 0.4):
  0  print_i32(i32)              7  out_of_bounds(index: i32, len: i32) -> ()
  1  print_f64(f64)              8  str_cmp(a: i32, b: i32) -> i32        (-1 | 0 | 1)
  2  print_bool(i32)             9  str_contains(s: i32, sub: i32) -> i32
  3  print_str(i32)             10  str_starts_with(s: i32, prefix: i32) -> i32
  4  i32_to_str(i32) -> i32     11  str_ends_with(s: i32, suffix: i32) -> i32
  5  f64_to_str(f64) -> i32     12  str_index_of(s: i32, sub: i32) -> i32  (-1 if absent)
  6  bool_to_str(i32) -> i32    13  str_slice(s: i32, start: i32, end: i32) -> i32

functions: imports 0..13 │ user fns (declaration order, from index 14) │ __alloc │ __concat │ __eq
exports:   every user fn by name │ memory │ __alloc
memory:    min 16 pages (1 MiB), grows on demand
data:      string literals from offset 16, 4-byte aligned; [len:i32 LE][utf-8 bytes]
global 0:  heap start (16-byte aligned, after static data)
```

0.3 added no imports or runtime helpers: structs and enums are laid out by compiler
emitted `__alloc` + constant-offset loads/stores, `match` uses structured control flow,
and string patterns reuse `__eq`. 0.4 appends the six string imports after
`out_of_bounds`; indices 0–7 and the order of runtime helpers and user functions are
unchanged, and all function indices after the imports shift by six accordingly. No
new internal helper was needed. The host implementation of every new import validates
what it can: `str_*` helpers read only the module's memory; `str_cmp` returns -1/0/1;
`str_slice` checks `0 <= start <= end <= len` before allocating and returns a fresh
string pointer, or throws a normal JS `Error` for an invalid range. The host has no
access to Romeo locals and cannot forge pointers into the module.

Runtime helper notes:

- `__alloc(n)` rounds to 8 bytes, grows memory one page at a time, and executes
  `unreachable` if `memory.grow` fails (allocation failure is a trap, not a null
  pointer).
- Array bounds checks inline as `local.get idx; i32.const N; i32.ge_u; if { local.get
  idx; i32.const N; call 7; unreachable }`, then `ptr + idx * slotSize` load/store.
- String bounds checks inline as `idx; load(ptr); i32.ge_u; if { idx; len; call 7;
  unreachable }`, then `i32.load8_u` at `ptr + 4 + idx`, where `ptr` is the string
  pointer. `for x in arr` loads are statically in range (counter `<u N` loop guard) and
  emit no `out_of_bounds` call.
- Calls never re-enter the allocator from user code other than through `__alloc`,
  `__concat`, host `*_to_str`, and host `str_slice` (which call the exported `__alloc`).
- The compiler resolves imports by name to fixed indices in `mod.imports`
  (`outOfBounds`, `strCmp`, `contains`, `startsWith`, `endsWith`, `indexOf`,
  `strSlice`); the tests assert that a module built with the old signature/no-op
  imports still instantiates when the new host functions are supplied in the right
  order.

Security posture in one line: **every memory access emitted by the compiler is either
a static data offset, an allocator-provided range, a checked array index, or a checked
string byte index; host helpers validate slice ranges and otherwise only read
allocator-provided string buffers**; source-level Romeo has no way to form or
dereference a raw pointer. Details and threat model: `docs/ROMEO_SECURITY.md`.

---

## 4. Memory model at 0.4 (and the path beyond)

| Kind | Where | Lifetime | Freed? |
| --- | --- | --- | --- |
| Locals (i32/f64/bool/str-ptr/array-ptr/struct-ptr/enum-ptr) | Wasm locals (stack) | function activation | automatic |
| String literals | static data segment | whole program | never (static) |
| Strings built by `+`, `to_str` or a valid `slice` | heap via `__alloc` | until program ends | never |
| Arrays built by literals/repetition | heap via `__alloc` | until program ends | never |
| Struct objects built by struct literals | heap via `__alloc` | until program ends | never |
| Enum objects built by `E::Variant(...)` | heap via `__alloc` | until program ends | never |

Guarantees at 0.4: no use-after-free (nothing is freed; memory only grows), no
out-of-bounds access (checked array and string indexes; `for-in` indexes are statically
in range; literals/repetition are the only array constructors), no double free, no
uninitialised reads through the language (array literals and repetitions initialise
every slot; struct literals initialise every field; enum constructors store the tag and
every payload field of the active variant; scalars must be initialised at `let`),
`slice` either returns a fully initialised new string or throws before allocating, and
host string helpers never mutate existing strings. No data races (single-threaded; no
shared memory). Structs and enums alias like arrays when copied. **Not** guaranteed:
bounded memory usage — a loop that concatenates strings, slices, builds arrays, or
constructs structs/enums leaks until exit ("leak-safe, not leak-free").

Path (0.4+, future; K-005): compiler-selected arena/region per function or block (escape analysis
decides whether an allocation can be released at block exit), then an optional
ownership/borrowing layer for long-lived data, then optional GC runtime as a module
variant — never mandatory. See `ROADMAP.md` phases 5–6.

---

## 5. Design decisions (ADR-style)

| # | Decision | Alternatives considered | Why |
| --- | --- | --- | --- |
| D1 | Wasm first, hand-written encoder; LLVM/native later | LLVM now; C transpile | zero-dependency compiler, instant `check`, browser parity; the encoder is ~450 lines and fully tested |
| D2 | Effects as simple declared names; callers must declare | full effect rows + handlers; no effects | catches "unexpected I/O" with one rule a beginner can state; handler/polymorphism is future work |
| D3 | `let` is mutable; no `let mut` in 0.2 | Rust-style mutability keyword | keeps 0.1 code valid; mutability keyword would be a breaking change — decide before 1.0 with migration |
| D4 | Arrays: fixed size `[T; N]`, heap-backed pointer, bounds-checked, aliasing references | stack arrays; slices; dynamic lists | minimal memory model that unlocks real programs; pointer semantics make passing cheap; no GC needed; fixed length is checkable at compile time |
| D5 | Bounds failure = host error `out_of_bounds` import + `unreachable` | a Wasm trap (`unreachable` only) | hosts get a precise message and normal error propagation; Wasm validation stays sound |
| D6 | f64→i32 saturating; i32 arithmetic wraps | trapping conversions/overflow | no data-dependent traps in normal numeric code; documented and tested |
| D7 | `for` is a native AST node lowered in codegen (no parser desugaring) | desugar to `while` in the parser | loop scope (pushed/pop), hidden counter/end locals and `continue` target live in one place; `break`/`continue` still use absolute label ids + a loop-context stack, tested across nested loops |
| D8 | Consts are literal-substituted by the checker; no const storage | a Wasm global per const | simplest correct implementation; forces consts to be truly static; supports array lengths |
| D9 | No `to_str` in const expressions | folding host formatting | compiler output must not depend on host locale/format |
| D10 | No array equality in 0.2 | pointer equality; element-wise `==` | pointer equality would silently compare identities; element-wise needs the trait machinery coming with stdlib |
| D11 | Structured types as `{kind:'array'}` with primitives left as strings | full type-object refactor now | minimal diff for 0.2; 0.3 added tagged `struct`/`enum` type objects alongside arrays, so strings-only primitives remain sufficient |
| D12 | Keep `romeo/` docs split: README (user) + docs/ (design) + ROADMAP + CHANGELOG | one mega-doc | users read README; contributors read docs/; history stays in CHANGELOG |
| D13 | Structs/enums: nominal heap objects behind `i32` pointers with reference semantics; declaration-order aligned fields, enum tag at 0 + payload at 8; no value copies, no auto equality/print | inline/stack values chosen by size; value-copy semantics; auto-derived `Eq`/`Display` | one uniform value model with arrays/strings; passing is cheap; recursive types just work; layout is trivial to explain and test. Cost: aliasing is observable and `==`/printing need explicit user code for now — both documented and listed as errors |
| D14 | `match`: arms in source order; syntactic exhaustiveness (enum variant covered only by an arm with irrefutable payload patterns, bool needs both literals, other types need wildcard; top-level wildcard covers all); no unreachable-arm diagnostic; no `|`/guards/struct patterns | full pattern-matrix analysis with `|`, guards, nested coverage; first-match semantics with warning on unreachable | a rule a beginner can state and the error can explain precisely (`missing: B, C`); keeps the checker small and predictable. Nested enum patterns work at runtime and are documented as refutable so a fallback arm is required |
| D15 | Strings are immutable byte sequences: `s[i]` returns byte `0..255` as `i32`; ordering by unsigned bytes; pure byte helpers `contains`/`starts_with`/`ends_with`/`index_of`/`slice`; index assignment rejected; no Unicode character abstraction in 0.4 | code-point/grapheme indexing; mutable strings; string objects with methods; UTF-8 validation on every operation | matches the `[len][bytes]` representation and `len` exactly; every operation is O(1) per byte with no hidden decoding or allocation; ASCII and protocol/byte parsing work naturally; Unicode helpers can be added later under a documented rule. Cost: `"é"[0]` is a byte, not a character — stated plainly in the spec/README. Reasons recorded as K-001 |
| D16 | `for x in array`: native AST `forEach`; iterable evaluated once; compile-time length so no bounds check; fresh element local per iteration (copy of scalar or pointer); scoped mutable loop variable; void body; no string/iterator support | desugar to an index loop in the parser; bind `x` directly to the array slot; iterate strings too; general iterator protocol | static length makes the loop cheap and provably in range; copying into a local means assigning `x` can never corrupt the array, and matches "loop variable is a value" in Python/Rust/Go-style element loops; pointer elements still alias as the language's value model requires. Reusing counted-loop labels keeps `break`/`continue` uniform. Reasons recorded as K-002 |
| D17 | ABI is append-only: add the six string imports at indices 8–13 rather than grouping them by topic; keep compiler runtime free of research/tooling code; maintain research in a separate versioned KB (`knowledge/`, `tools/kb.mjs`) with sourced decisions K-001…K-022 | reorder imports logically (breaking old indices); embed KB data or docs in the compiler bundle; keep research only as prose in docs | index stability is a compatibility promise and existing modules/tools must not silently get different imports; the compiler stays tiny and browser-safe (no Node `fs`); the KB is validated, searchable and versioned independently, and records rejected/future ideas so they are not re-litigated. Cost: every module now carries six unused import declarations for programs that do not use strings (+117 bytes of fixed boilerplate) |

---

## 6. Correctness process

- **Regression suite** (`test/romeo.test.js`, `test/structs.test.js`,
  `test/strings_iter.test.js`, `test/knowledge.test.js`, 269 tests): every feature gets
  positive and negative tests; golden outputs for all examples; CLI exit codes; Wasm
  validity checks (`WebAssembly.validate`) on every example and every compiled test
  program. The 0.3 suites covered struct/enum layouts, aliasing, field assignment,
  constructors, every `match` pattern kind, scrutinee-once evaluation, binding scope,
  exhaustiveness rules, header ambiguity and the exact diagnostics; the 0.4 suites add
  byte indexing/ordering/helpers and their errors, invalid UTF-8, `for-in` evaluation
  count, copy semantics, scoping, non-array and body diagnostics, plus KB schema,
  reference, evidence, search and CLI tests.
- **Differential const/runtime testing**: each constant expression in the suite is also
  run as a runtime expression and both results must match (guards D8 against drift
  between the const evaluator and the Wasm code generator); 0.4 extends this to string
  ordering across ASCII, non-ASCII bytes, prefixes, empty strings and NUL bytes.
- **Knowledge-base validation**: `test/knowledge.test.js` runs `validateKb` over the
  committed KB and 19 deliberately broken mutations, plus `tools/kb.mjs` CLI tests.
  Implemented decisions must cite existing files; unimplemented decisions must not
  claim a version or evidence. `node tools/kb.mjs validate` is part of the release
  checklist, not part of `npm test` (the suite invokes the same exported validator
  directly).
- **Limits honesty**: tests assert the *current* documented limits (e.g. no f64 `%`, no
  mixed arithmetic) so that a future change that silently removes a check fails a test.
- **Known gaps** are listed in README "Limits" and `docs/ROMEO_SECURITY.md`; nothing is
  marked complete without an implementation and tests (quality gates in the brief).
- Still open: coverage-guided lexer/parser fuzzing, a reference interpreter, broader
  optimizer differential coverage, sanitizer-equivalent Wasm checks, source maps, and
  benchmarks across languages. Romeo has seeded source mutation tests, property tests,
  folding on/off differential tests, and a focused folding benchmark.

## 7. Module map after 0.4

```
src/lexer.js     tokens incl. struct enum match :: => . (plus 0.2/0.4 tokens; no new tokens in 0.4)
src/parser.js    AST incl. struct/enum decls, struct literals (noStructLiteral headers), field access/assign,
                 enum ctors, match + patterns; 0.2 arrays/for/casts/index assign; 0.4 forEach + for-in
                 header disambiguation (range loop vs array element loop)
src/checker.js   type collection/layout + nominal struct/enum types + field/ctor/match/exhaustiveness checking;
                 const evaluation incl. bytewise string ordering; arrays/casts/loops; effects; 0.4 string
                 indexing/order/helper checks, forEach checking, immutable string index assign error
src/wasm.js      struct/enum allocation and offset loads/stores, emitMatch/emitPatternTest, string-pool
                 annotation-key skip; array codegen, bounds import, break/continue depths; 0.4 emitStringByte,
                 forEach codegen, str_cmp ordering, string helper calls (imports 0..13)
src/runner.js    rewritten for 0.4 (14 imports: print_i32…out_of_bounds, str_cmp, str_contains,
                 str_starts_with, str_ends_with, str_index_of, str_slice; byte helpers; slice error)
src/cli.js       unchanged commands; error output for traps, bounds errors and slice errors
src/index.js     compile(source) unchanged contract; VERSION 0.4.0
test/            test/romeo.test.js (148: 0.1/0.2 suites + shapes/text goldens + integration),
                 test/structs.test.js (35), test/strings_iter.test.js (54), test/knowledge.test.js (32)
                 — 269 total
knowledge/       sources.json (18), decisions.json (22: K-001…K-022), CHANGELOG.md, README.md
tools/kb.mjs     dependency-free validate/search/list/show CLI + library; never imported by src/
examples/        12 programs (text.romeo added in 0.4)
```
