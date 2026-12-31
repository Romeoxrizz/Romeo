# Romeo ownership and borrowing rules

Status: proposed language rules, not implemented compiler behavior. The current
compiler still uses pointer-backed shared references for arrays, structs, and
enums, and does not diagnose moves. This document defines the target contract
before syntax or compiler behavior is changed.

## Ownership modes

Romeo distinguishes values from heap-backed values. `i32`, `f64`, and `bool`
are copied by value. `str`, arrays, structs, and enums are owned values unless
their type is explicitly borrowed. A move transfers the one owning binding; it
does not copy the heap object.

Function parameters use one of three explicit modes for heap-backed values:

```romeo
fn consume(value: own Vector<i32>) { ... }
fn inspect(value: &Vector<i32>) -> i32 { ... }
fn append(value: &mut Vector<i32>, item: i32) { ... }
```

`own T` transfers ownership into the callee. `&T` is a shared, read-only
borrow. Any number of shared borrows may overlap. `&mut T` is an exclusive,
read/write borrow; while it is live, no other shared or mutable borrow and no
access through the owner is allowed. Borrow arguments are written explicitly at
calls as `inspect(&items)` and `append(&mut items, value)`.

Unqualified heap types in existing Romeo source retain their current legacy
shared-reference behavior during migration. New APIs must spell `own`, `&`, or
`&mut`; a later language version can make that requirement universal after
packages have migrated. Scalars keep their current by-value behavior.

## Moves and use-after-move

- Passing an owned heap value to an `own T` parameter moves it.
- Assigning an owned heap value to another binding moves it. Reassignment can
  initialize a moved binding again.
- Returning an owned heap value transfers it to the caller. A function cannot
  return `&T` or `&mut T`; Romeo has no lifetime parameters to prove that such a
  reference outlives the callee.
- A whole owned local can be moved. Moving an aggregate field or an indexed
  element is rejected in the first implementation; collection APIs must remove
  elements by returning them from a function such as `vector_pop`.
- Reading scalar fields and scalar array elements copies those values. Reading
  a heap-backed field or element borrows it; passing it to an owned parameter
  requires an explicit operation that produces an owned value.
- Every use of a moved binding is a compile error naming the binding and the
  source location where it moved. Branch joins use definite-state analysis: a
  value moved on either incoming path is treated as moved after the join unless
  both paths initialize it again. Loop analysis must not permit a use that is
  unsafe on a later iteration.

## Borrow lifetimes and mutation

Borrows are lexical and cannot escape their declaring block. Romeo ends a
borrow after its last use when that point is unambiguous; otherwise it lasts to
the end of the smallest containing block. A move, reassignment, or conflicting
borrow of the owner during that interval is rejected. A shared borrow cannot be
used to mutate fields or array elements. Mutation requires an exclusive borrow
or an owned local value.

Borrowed values cannot be stored in structs, enums, arrays, globals, host-call
payloads, or worker arguments. Romeo functions remain synchronous in this rule
set, so no borrow crosses an `await` or task boundary. If async functions are
added later, their rules must prohibit a borrow from surviving suspension unless
the executor can prove the owner remains pinned and exclusive.

Generic parameters may be instantiated with owned values or borrows only when
the function's declared parameter mode permits it. Generic code cannot silently
upgrade `&T` to `&mut T` or `own T`; trait methods follow the mode declared in
the trait signature. Method syntax uses the same rules as an explicit first
parameter.

## Memory behavior

Ownership checking prevents invalid aliases and use-after-move; it does not by
itself reclaim allocations. The first implementation keeps Romeo's current
arena and bump-allocation behavior. No destructor is run on a move. A later
reclamation design must define object destruction, cycles, and runtime failure
before claiming leak-free memory.

## Required diagnostics and tests

The checker must report duplicate mutable borrows, mutable/shared conflicts,
mutation through `&T`, moving a borrowed value, use after move, borrowed return,
borrow escape through aggregate storage, and a possibly moved value at branch
or loop joins. Tests must pin the primary and secondary source spans.

Migration tests must first record the current shared-alias behavior for the
packages that depend on it: `collections`, `hashmap`, and `maps`. The migrated
tests then check which APIs take `&T`, `&mut T`, or
`own T`, and prove that independent values remain independent while intentional
mutations remain visible through shared owner identity. User-facing helpers such
as `vector_push`/`vector_pop` and `hash_set`/`hash_remove` must keep their
existing results and capacity/error behavior during migration.
