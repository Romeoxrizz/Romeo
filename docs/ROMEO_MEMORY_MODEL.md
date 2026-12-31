# Romeo Memory Model

Status: describes the current Wasm and native runtimes. Heap allocation uses a bump
pointer/list allocator, with automatic function-scoped Wasm arena restoration for
scalar-boundary functions and conservative loop-body regions on both backends. This is
not a general ownership system or tracing collector.
Companion documents:
[`ROMEO_SPEC.md`](ROMEO_SPEC.md) (language semantics),
[`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md) (compiler + ABI),
[`ROMEO_SECURITY.md`](ROMEO_SECURITY.md) (threat model and guarantees).
The proposed ownership and borrowing contract is in
[`ROMEO_OWNERSHIP_DESIGN.md`](ROMEO_OWNERSHIP_DESIGN.md); its rules are not yet
implemented by the compiler.

## 1. Principles

1. **One address space.** Runtime data lives in wasm locals or the module's single
   linear memory. There is no separate stack/heap in source terms and no raw pointers
   in the language.
2. **Every access is accounted for.** The compiler is the only code that reads or
   writes memory; it emits either a static data offset, an allocator-provided range, or
   a bounds-checked index.
3. **Reclaim only where escape is ruled out.** The compiler restores temporary storage
   at proven scalar function boundaries and selected loop iterations. Other allocations
   remain live until process/module exit.
4. **No undefined behaviour for source-level programs.** Integer overflow wraps,
   out-of-range indexes stop the program cleanly, uninitialised memory is never
   readable through the language.

## 2. Where values live

| Value kind | Representation | Storage | Lifetime |
| --- | --- | --- | --- |
| `i32` | wasm `i32` | wasm local / operand stack | function activation |
| `f64` | wasm `f64` | wasm local / operand stack | function activation |
| `bool` | wasm `i32` (0 or 1) | wasm local / operand stack | function activation |
| `str` | wasm `i32` pointer | pointer in local; bytes in linear memory | reclaimed at scalar-boundary function exit or eligible loop-iteration exit; otherwise retained |
| `[T; N]` | wasm `i32` pointer | pointer in local; slots in linear memory (struct/enum elements are 4-byte pointers) | reclaimed at scalar-boundary function exit or eligible loop-iteration exit; otherwise retained |
| `struct S` | wasm `i32` pointer | pointer in local; fields in a heap object (`size` bytes) | reclaimed at scalar-boundary function exit or eligible loop-iteration exit; otherwise retained |
| `enum E` | wasm `i32` pointer | pointer in local; `[tag: i32][payload fields]` in a heap object | reclaimed at scalar-boundary function exit or eligible loop-iteration exit; otherwise retained |

### 2.1 Linear memory layout

```
byte 0 .. 15        reserved (zero); static data starts at 16
byte 16 .. cursor-1 static string literals, 4-byte aligned:
                    each is [len: i32 little-endian][utf-8 bytes], padded to 4 bytes
cursor .. heapStart-1 padding to 16-byte alignment (heapStart)
global 0            heap pointer, initialised to heapStart
heapStart .. ...    bump-allocated strings, arrays, struct objects and enum objects
```

- Strings: `str` points at the length field. Length is a **byte** count (`i32`,
  non-negative in practice). Literal bytes are UTF-8 and may contain `\0`; there is no
  terminator. In 0.4 a `slice` may cut a multi-byte sequence, so a runtime string is
  best seen as an arbitrary byte sequence; the host prints invalid bytes as U+FFFD. An
  empty string is `len = 0` with no bytes (still 4 bytes allocated).
- Arrays: a `[T; N]` points at `N` contiguous slots starting at the pointer itself.
  Slot size is `slotSize(T)`: **8 bytes for `f64`**, **4 bytes** for `i32`, `bool`,
  `str`, and nested arrays. Offsets are `index * slotSize(T)`; the base is 8-byte
  aligned so `f64` slots are aligned.
- The pointer value is an `i32` byte offset in linear memory (not a wasm table index).

### 2.2 Struct and enum layout (0.3)

- **Struct object:** fields in declaration order, each at the next offset aligned to
  `slotSize(fieldType)` (4 bytes for `i32`/`bool`/`str`/array/struct/enum pointers,
  8 for `f64`). The object size is the end of the last field rounded up to 8 bytes,
  minimum 8 bytes. Example: `struct Mixed { a: i32, b: f64, c: i32 }` → `a` at 0,
  4 bytes padding, `b` at 8, `c` at 16, size 24. `struct Empty { }` → size 8, no
  fields. Every allocation is 8-byte aligned, so `f64` fields are naturally aligned.
- **Enum object:** 4-byte tag at offset 0 (the variant's zero-based declaration index),
  payload fields laid out from **offset 8** exactly like struct fields (offset 8 is
  already 8-aligned). Size is the maximum end over all variants (at least 8, rounded to
  8). Example: `enum Shape { Dot, Circle(f64), Box(Rect) }` → tag at 0; `Circle`'s
  `f64` payload at 8; `Box`'s `Rect` pointer payload at 8; size 16.
- Offsets, tags and sizes are computed by the checker at compile time and attached to
  the type objects/AST; they are immediate offsets in loads/stores and never computed
  from source data at runtime. The two examples are pinned by tests and by the layout
  rules in `ROMEO_SPEC.md` §3.1–3.2. Object sizes above `2147483647` bytes are
  compile errors.

### 2.3 Initial memory and growth

- Initial memory is `max(16 pages, ceil((heapStart + 1024) / 65536))` pages
  (16 pages = 1 MiB minimum). Static data must fit in the initial pages (a compile error
  by construction only if a literal is large enough to exceed addressable memory).
- `__alloc(n)` rounds `n` up to a multiple of 8 bytes, advances global 0, and grows
  memory one 64 KiB page at a time until the new heap end fits. Memory pages are
  zero-initialised by the wasm engine, but nothing relies on zero bytes being
  meaningful: every field of every allocation is written by the compiler-generated code
  before it can be read.

## 3. Allocation

- `__alloc(n: i32) -> i32` is a module-internal function exported for the host's
  `*_to_str` helpers. It returns the **old** heap pointer and bumps global 0 by
  `((n + 7) & ~7)`.
- If `memory.grow` returns `-1`, `__alloc` executes `unreachable` — allocation
  failure is a trap, never a null pointer or a wraparound.

### 3.1 Safe function-scoped reclamation

For functions whose parameters are only `i32`, `f64` or `bool`, and whose return is
either void or one of those scalar types, the Wasm emitter saves the heap pointer on
entry and restores it on every normal and explicit return when the function can
allocate. The emitter omits this bookkeeping when its allocation analysis proves the
function and its call graph do not allocate. Any strings, arrays, structs or enums
allocated during a reclaimable call are temporary to the call. The type rule
prevents a heap pointer from entering through a parameter or leaving through a return;
the language has no mutable global values or function values that could retain one.
Nested calls preserve their caller's allocations because each frame restores its own
saved pointer.

This safely reuses temporary heap space, including allocations made by callees, while
retaining the existing shared-reference semantics inside the call. It applies to
generic instances after type substitution when their concrete signature is scalar.
Functions with heap-reference parameters or returns keep the old non-reclaiming
behavior, because those references may be held by callers. Wasm memory pages remain
grown after an arena reset; only the allocation pointer is reclaimed. This is a safe
arena optimization, not full ownership checking, cycle collection, or a promise that
all long-running programs have bounded memory.

### 3.2 Conservative loop-body regions

Both emitters also mark/reset around each iteration of a `while` or counted `for` loop
when static inspection proves the body contains only local declarations and pure
expressions. The proof rejects calls, assignments, heap writes, returns, `break`,
`continue`, and nested loops. Consequently, a body cannot publish a temporary pointer
through a function call, mutate an object that outlives the iteration, or skip the
reset. The loop condition and counted-loop bounds are evaluated outside the region.
Wasm restores its bump pointer; native C frees allocation-list entries created since
the mark. Any loop outside this narrow subset keeps the prior lifetime behavior.
Returned values remain valid because only the loop body’s private allocations are
reclaimed.
- If `n` is negative or the rounded addition overflows 32 bits, the allocator's
  behavior is unspecified; source-level programs cannot request such sizes because:
  - string sizes come from literal lengths + concatenation lengths + host
    `to_str` outputs, all checked in normal program flows (a program that keeps
    concatenating eventually hits the normal allocation trap);
  - array sizes are compile-time constants rejected above 2 GiB
    (`len * slotSize(elem) > 2147483647` is a compile error);
  - struct/enum object sizes are compile-time constants computed from their field
    types; sizes above 2 GiB are rejected by the checker.
- `__concat(a, b)` allocates `4 + len(a) + len(b)` bytes once and copies both byte
  ranges with `memory.copy`.
- Host string builders (`i32_to_str`, `f64_to_str`, `bool_to_str`) call the exported
  `__alloc` for `4 + bytes.length` and write `[len][bytes]` themselves.
- Host `str_slice(s, start, end)` checks `start >= 0 && end >= start && end <= len`
  **before** touching the heap (an invalid range throws a JS `Error` and allocates
  nothing). It copies the selected bytes out of the module's memory view with
  `hay.slice(start, end)` first, then calls `__alloc(4 + (end - start))` and writes
  `[len][bytes]`. The copy-before-allocate order matters because a `memory.grow` inside
  `__alloc` detaches previously created views. No other string helper allocates.

### 3.1 Array construction

- `[e1, …, eN]`: allocate `N * slotSize(T)` bytes, then store each element at its slot
  offset in order (left-to-right evaluation). Allocation happens every time the literal
  is evaluated (for example, on each loop iteration).
- `[value; N]`: allocate once, evaluate `value` **once** into a temporary local, then
  run a runtime fill loop for `N > 0` (`i <u N`) storing the temporary into each slot.
  For `N == 0` nothing is stored.
- `N == 0` arrays are valid: allocation is zero bytes (still returns a pointer) and no
  index is in range.

### 3.2 Struct and enum construction (0.3)

- `P { f1: e1, f2: e2, ... }`: allocate `size` bytes once, then evaluate each field
  value in **source order** and store it at the field's compile-time offset. Every
  declared field is assigned exactly once (the checker requires all fields, in any
  order). An empty struct literal allocates 8 bytes and stores nothing.
- `E::V(a1, ..., ak)`: allocate `size` bytes, store the tag (`i32.store` at offset 0),
  evaluate arguments left to right, and store each at its payload offset. A unit
  constructor (`E::V` or `E::V()`) allocates `size` bytes and stores only the tag.
  The bytes of larger, inactive variants remain as allocator gave them (zero from the
  Wasm engine) and are never read: the tag selects which payload layout a `match`
  loads.
- Struct and enum construction happens on every evaluation (including inside loops and
  function calls); nothing is cached. Arrays of structs/enums store pointers: a
  literal `[Point { ... }, Point { ... }]` allocates each object plus the pointer
  array, while `[p; 2]` reuses the same object pointer twice (aliasing).

## 4. Access and bounds checking

- Reads `a[i]` and writes `a[i] = v` evaluate the array pointer and index once each
  (index kept in a temporary local), then emit:

  ```
  local.get idx
  i32.const N
  i32.ge_u            ;; unsigned: true for idx >= N, including negative idx
  if
    local.get idx
    i32.const N
    call 7            ;; env.out_of_bounds(index, len) -> host throws Error
    unreachable       ;; keeps validation total; never reached when host throws
  end
  local.get idx
  i32.const 2 or 3    ;; shift: log2(slotSize)
  i32.shl
  i32.const ptr       ;; (re-loaded / kept)
  i32.add
  i32.load / f64.load  (or store for assignment)
  ```

- The unsigned compare means one check covers both `i < 0` and `i >= N`.
- The host implementation throws a normal JavaScript `Error` with message
  `index out of bounds: the length is <N> but the index is <i>`. The CLI catches it,
  prints `romeo: <message>`, and exits 1; the playground shows it next to any output
  already printed. Because the host throws before `unreachable`, execution never
  continues with an invalid address.
- **String reads `s[i]` (0.4):** the string pointer and index are evaluated once each
  into locals; the length is loaded from `[ptr]` and the same unsigned check runs
  (`idx >=u len` → `out_of_bounds(idx, len); unreachable`), then `i32.load8_u` reads
  `ptr + 4 + idx`. The result is a byte `0..255` widened to `i32`. String writes are
  rejected by the checker (`strings are immutable`), so there is no string store path.
- **`for x in arr` loads need no check:** the loop counter runs from 0 to `N-1` under
  the same unsigned guard, so every element load is statically in range.
- Chained indexes (`rows[i][j]`) check the outer index first, load the inner pointer,
  then check the inner index.
- **Struct fields and enum payloads need no runtime bounds check:** the offset is a
  compile-time constant inside an object the compiler allocated (or received from a
  constructor of that exact nominal type), and types are nominal so a value of type `P`
  always points to a `P` layout. `p.x` loads at the field offset; `p.x = v` stores at
  it. `match` loads the tag at offset 0 and loads payload fields only from the arm
  whose tag test passed, so a `match` never reads a payload that is not present.
- String helpers (`contains`, `starts_with`, `ends_with`, `index_of`, `slice`) read
  through the host using the length header; `slice` additionally validates its
  `(start, end)` range. None of them writes to an existing string.

## 5. Aliasing and mutation

- Assignment (`let b = a`), argument passing, and returning an array, struct or enum
  copy only the **pointer**. Aliases share all slots/fields; writes are immediately
  visible through every alias (documented in `ROMEO_SPEC.md` and the README "New in
  0.3" example, where mutating a `Rect` changes the area of a `Shape::Box` holding the
  same `Rect`). A `for-in` loop variable is a **copy of the element value** (a scalar
  copy or a pointer copy); assigning to the loop variable never writes the array slot.
- There are no references to locals, no references to scalars, and no references to
  array slots: only whole arrays, structs, enums and strings are pointer values (and
  strings are immutable). There is no way to copy a struct/enum by value or take the
  address of a field or local in 0.4.
- Because heap references are never exposed as raw pointers, an alias can
  never dangle. There is no ownership or immutability protection in 0.4 — concurrent
  mutation is not an issue yet because wasm is single-threaded and no threads/shared
  memory are used.
- `str` values are immutable: concatenation, `to_str` and `slice` always allocate a new
  string and never write through an existing string pointer. `slice` of any valid
  range returns a fresh pointer, even for a full-length slice.

## 6. Guarantees and non-guarantees

Guaranteed for programs that pass the checker:

- **No out-of-bounds memory access** from source-level code: array indexes and string
  byte indexes are checked; string lengths are stored and trusted only as produced by
  literals/`__concat`/`slice`/host builders; `slice` validates `0 <= start <= end <=
  len` before allocating; static data offsets come from the compiler's own string pool.
- **No source-visible use-after-free from compiler-managed regions.** Region eligibility
  is conservative and excludes calls, heap writes, early exits, and nested loops.
- **No uninitialised reads via the language**: array constructors write every slot;
  struct literals write every field; enum constructors write the tag and the active
  variant's payload fields, and `match` reads only the payload of the matching tag;
  scalars and strings must be initialised at `let`; constants are substituted.
- **No null pointer** as a Romeo value: there is no null and no way to make a pointer
  from an integer.
- **Failure is contained**: division/remainder by zero, allocation failure, array/string
  bounds errors and invalid `slice` ranges stop execution rather than corrupting memory.
- **No data races** in the current single-threaded model (no threads, no shared
  memory, no atomics).

Not guaranteed:

- **Bounded memory / no leaks for all programs.** Scalar-boundary function frames and
  proven pure loop bodies reclaim temporaries. Heap references that escape through
  returns, parameters, mutation, or calls are retained; repeated escaping allocations
  can still exhaust memory (allocation then traps).
- **Bounded stack.** Deep recursion (including tail recursion) grows the wasm stack and
  eventually traps; there is no tail-call guarantee.
- **Confidentiality of memory.** Reclaimed heap contents are not zeroed on reuse and
  there is no memory zeroing on exit; the host can read all of
  linear memory through its exports. Do not keep secrets in a module you do not trust.
- **Resource quotas.** The host does not limit memory pages, instruction count, or
  output size; embedders that accept untrusted programs should add their own limits
  (wasm engines offer memory limits and interruption hooks).
- **Protection from host bugs.** The host reads `[len][bytes]` from memory; the
  compiler guarantees lengths are consistent, but a buggy host can still misbehave.

## 7. Why a bump allocator (and what would replace it)

A bump allocator is ~20 wasm instructions, has zero per-object headers, and never
moves objects. Scalar-boundary function frames now restore their saved allocator
position, so their temporary objects can be reused without moving live references.
Heap references crossing such a frame still require the non-reclaiming path; those
allocations can grow without bound. Conservative loop regions (§3.2) also reclaim
temporary allocations without changing the allocation strategy.

## 8. Further memory work (K-005)

Options were evaluated in [`ROMEO_LANGUAGE_RESEARCH.md`](ROMEO_LANGUAGE_RESEARCH.md)
and [`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md) §4; function-scoped reclamation is
the first implemented step. Broader reclamation remains future work:

1. **Broader loop-iteration regions** — the current pass only handles pure bodies with
   local declarations. Extending it requires sound escape analysis for calls,
   conditional writes, and arrays/structs stored into other heap objects.
2. **Mark-sweep GC** behind the same `__alloc` interface — precise stack maps would be
   required, which the current "every value is a local/operand" design makes feasible
   but not free; would be an optional module variant, never mandatory.
3. **Reference counting** with cycle-free-by-construction rules — simplest to reason
   about but adds a header to every value and requires ruling out cycles (arrays can
   currently alias/cycle arbitrarily).

Any choice must keep: bounds-checked access, no dangling pointers, no hidden heap
required for pure scalar programs, and an honest statement of what is not guaranteed.
Tests for the memory invariants live in `test/romeo.test.js` (arrays, runtime, CLI
describes: bounds errors for reads/writes/negative indexes, zero-length arrays,
aliasing through assignment and calls, memory growth with a 20,000-element array, and
allocation via long string concatenation), `test/structs.test.js` (struct field
loads/stores and alignment with mixed-size fields, arrays of structs, aliasing of
structs/enums through assignment, calls, struct fields and enum payloads, recursive
type declarations, empty structs, and match payload loads after tag checks), and
`test/strings_iter.test.js` (string byte loads including `0..255` and negative/too-large
indexes, invalid `slice` ranges producing the exact error with no result returned,
invalid UTF-8 results, and `for-in` evaluation, scoping and copy semantics).
