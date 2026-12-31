# The Romeo Language Specification — version 1.0.0

Status: current implemented language, matching compiler `1.0.0`, the test suites in
`test/romeo.test.js`, `test/structs.test.js`, `test/strings_iter.test.js`,
`test/generics.test.js`, `test/generic_types.test.js`, `test/traits.test.js` and
`test/knowledge.test.js`, `test/compiler_stages.test.js`, `test/folding.test.js`,
`test/fuzz.test.js`, and knowledge base `kb-2026-12-30.6`. This document describes
what exists, not what is planned; future work and the reasoning behind it live in
[`ROADMAP.md`](../ROADMAP.md) and the [`knowledge/`](../knowledge/README.md) knowledge
base, and design rationale in [`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md).

Romeo is a small, statically typed, expression-oriented language that compiles to
WebAssembly. Programs are plain UTF-8 text. The compiler is dependency-free JavaScript.

## 1. Lexical structure

- **Encoding:** UTF-8. Line breaks separate nothing syntactically (there is no
  newline-sensitivity); statements and declarations are delimited by grammar.
- **Whitespace:** spaces, tabs, `\r`, `\n` are ignored except as token separators.
- **Comments:** `//` to the end of the line. `///` is an ordinary comment (doc-comment
  convention only).
- **Identifiers:** `[A-Za-z_][A-Za-z0-9_]*`. Keywords cannot be identifiers.
- **Keywords:**
  `fn`, `let`, `if`, `else`, `while`, `for`, `in`, `return`, `break`, `continue`,
  `needs`, `const`, `struct`, `enum`, `match`, `as`, `true`, `false`, `i32`, `f64`,
  `bool`, `str`, `trait`, `impl`. `struct`, `enum` and `match` became keywords in 0.3
  and `trait`/`impl` in 0.5, so they cannot be used as variable or function names.
- **Integer literals:** decimal digits, optional `_` separators (`1_000_000`). Range:
  `0 .. 2147483647`. The single literal `2147483648` is accepted only directly as the
  operand of unary `-` (producing `-2147483648`, the minimum `i32`); any other occurrence
  is a compile error `integer literal out of i32 range`. Larger values are rejected by
  the lexer.
- **Float literals:** digits, `.`, digits (`1.5`, `0.25`); a decimal point and at least
  one digit after it are required. No exponent notation (`1e9`), no leading `.5`.
- **String literals:** `"..."` with escapes `\n \t \r \\ \" \0`. Raw newlines inside a
  string are not allowed; other characters are taken literally (UTF-8).
- **Operators and punctuation:**
  `+ - * / % == != < <= > >= && || ! = += -= *= /= %= ( ) { } [ ] , : ; . :: => .. ..= ->`.
  `.` is field access (and part of float literals), `::` names an enum variant, and
  `=>` separates a `match` pattern from its arm body.
- **`;`** is *only* a token inside `[value; count]` (array repetition) and `[T; N]`
  (array type). It is never a statement terminator.

## 2. Grammar

```
program    := (fnDecl | constDecl | structDecl | enumDecl | traitDecl | implDecl)*
constDecl  := 'const' IDENT (':' type)? '=' expr
fnDecl     := 'fn' IDENT typeParams? '(' params? ')' ('->' type)? needsClause? block
typeParams := '<' IDENT (':' bound ('+' bound)*)? (',' IDENT (':' bound ('+' bound)*)?)* '>'
bound      := IDENT
traitDecl  := 'trait' IDENT '{' methodSig* '}'
methodSig  := 'fn' IDENT '(' 'self' (',' param)* ')' ('->' type)?
implDecl   := 'impl' IDENT 'for' type '{' methodDecl* '}'
methodDecl := 'fn' IDENT '(' 'self' (',' param)* ')' ('->' type)? needsClause? block
params     := param (',' param)*
param      := IDENT ':' type
needsClause:= 'needs' '{' IDENT (',' IDENT)* '}'
structDecl := 'struct' IDENT typeParams? '{' (IDENT ':' type (',' IDENT ':' type)* ','?)? '}'
enumDecl   := 'enum' IDENT typeParams? '{' variant (',' variant)* ','? '}'
variant    := IDENT ('(' type (',' type)* ')')?
type       := 'i32' | 'f64' | 'bool' | 'str' | IDENT ('<' type (',' type)* '>')? | '[' type ';' (INT | IDENT) ']'

block      := '{' stmt* tailExpr? '}'
stmt       := 'let' IDENT (':' type)? '=' expr
            | IDENT ('=' | '+=' | '-=' | '*=' | '/=' | '%=') expr
            | expr '[' expr ']' '=' expr
            | expr '.' IDENT '=' expr
            | 'while' expr block
            | 'for' IDENT 'in' expr ('..' | '..=') expr block
            | 'for' IDENT 'in' expr block              -- array element iteration (0.4)
            | 'break' | 'continue'
            | 'return' expr?
            | expr                    -- only if expr is a call, if- or match-expression
tailExpr   := expr                  -- the last expression before '}'

expr       := or
or         := and ('||' and)*
and        := equality ('&&' equality)*
equality   := comparison (('==' | '!=') comparison)*
comparison := additive (('<' | '<=' | '>' | '>=') additive)*
additive   := multiplicative (('+' | '-') multiplicative)*
multiplic. := unary (('*' | '/' | '%') unary)*
unary      := ('-' | '!') unary | postfix
postfix    := primary ('[' expr ']' | '.' IDENT | 'as' type)*
primary    := INT | FLOAT | STR | 'true' | 'false' | IDENT | call
            | IDENT ('::' '<' type (',' type)* '>')? '::' IDENT ('(' (expr (',' expr)*)? ')')?   -- enum constructor
            | IDENT '{' (IDENT ':' expr (',' IDENT ':' expr)* ','?)? '}'   -- struct literal
            | '(' expr ')' | ifExpr | matchExpr | arrayLiteral
call       := IDENT '(' (expr (',' expr)*)? ')'
ifExpr     := 'if' expr block ('else' (ifExpr | block))?
matchExpr  := 'match' expr '{' (matchArm (',' matchArm)* ','?)? '}'
matchArm   := pattern '=>' (expr | block)
pattern    := '_' | IDENT | INT | '-' INT | FLOAT | '-' FLOAT | STR | 'true' | 'false'
            | IDENT '::' IDENT ('(' (pattern (',' pattern)*)? ')')?
arrayLiteral := '[' expr ';' (INT | IDENT) ']'
             | '[' expr (',' expr)* ','? ']'
```

Notes:

- Empty `[]` is not a literal; write `[value; count]` or at least one element.
- `needs { }` (empty braces) is rejected; omit `needs` entirely for pure functions.
- `else if` chains are allowed.
- **Struct literal ambiguity:** `IDENT '{'` is only read as a struct literal where an
  expression is expected. In the header of `if`, `while`, `for` (start and end) and the
  scrutinee of `match`, a bare `IDENT` followed by `{` is *not* a struct literal, so
  `if p.x == 2 { ... }` and `if go { ... }` keep working. Wrap the literal in
  parentheses when it is the whole header: `if (P { x: 3 }).x == 3 { ... }`, or put it
  inside a call or array (`if is_two(P { x: 2 }) { ... }`). Blocks, parentheses, call
  arguments, array literals, and match arm bodies reset to normal expression parsing.
- An empty match `match x { }` is rejected (`match must have at least one arm`).
- **`for` header ambiguity:** after `for IDENT in expr`, the next token decides the loop
  kind: `..`/`..=` is a range, `{` starts an array-iteration body, and anything else is
  `expected '..', '..=' or '{' after the for-in expression, found ...`. As in `if` and
  `while` headers, a bare `IDENT` followed by `{` in the header expression is not a
  struct literal.
- `match` arms must be separated by `,`; a trailing comma before `}` is allowed. The arm
  body is either an expression or a `{ ... }` block. No `|` alternatives and no guards
  in 0.4.
- `let` bindings and parameters are the only names for values. A `const` name is not a
  variable and cannot be assigned. Inside a function, a local `let` with the same name
  as a constant hides the constant for that scope (the lookup checks locals first); use
  distinct names when in doubt.

## 3. Types

```
Type := i32 | f64 | bool | str | IDENT | [Type; N]   (N is a non-negative i32 constant)
```

`IDENT` names a `struct` or `enum` declared at the top level of the same file.

| Type | Values | Runtime representation |
| --- | --- | --- |
| `i32` | 32-bit signed integers, `-2147483648 .. 2147483647` | wasm `i32` |
| `f64` | IEEE-754 double precision floats | wasm `f64` |
| `bool` | `true`, `false` | wasm `i32`, 1 or 0 |
| `str` | immutable UTF-8 byte strings (may be empty, may contain `\0`) | wasm `i32` pointer to `[len:i32 LE][bytes]` |
| `[T; N]` | fixed-length array of exactly `N` elements of type `T` | wasm `i32` pointer to `N` slots |
| `struct S` | a record with the declared fields | wasm `i32` pointer to a heap object |
| `enum E` | one of the declared variants, with optional payload | wasm `i32` pointer to a heap object |

- There is **no `null`, no `void` value, no implicit conversion** between types.
- Types are **nominal**: `struct A { x: i32 }` and `struct B { x: i32 }` are different
  types, and a struct is never equal to an enum or a primitive. Arrays remain
  structural: `[i32; 2]` and `[i32; 3]` are different types.
- `slotSize(T)` is 8 bytes for `f64` and 4 bytes for everything else (struct/enum
  pointers, arrays, `str`, and `i32`/`bool` are all one wasm `i32`).
- **Structs and enums are always reference values** (heap pointers): a field of struct
  type, a struct in an array, an enum payload, and a local all hold the pointer (4
  bytes). They are allocated by `__alloc` on every literal/constructor evaluation and
  are never freed in 0.4 (see §8).
- **`str` is immutable.** `s[i]` reads byte `i` as an `i32` in `0..255`; strings compare
  with `== != < <= > >=`; `contains`, `starts_with`, `ends_with`, `index_of` and `slice`
  are builtins. All of these are byte-based, not character- or grapheme-based. See §6.6.

### 3.1 Struct layout

Fields are laid out in **declaration order**, each aligned to `slotSize(fieldType)`
(4 or 8 bytes). The object size is the end offset rounded up to 8 bytes, with a minimum
of 8 bytes (so every object is distinct and 8-byte aligned):

```
struct Mixed { a: i32, b: f64, c: i32 }   // offset 0: a (4), pad 4, offset 8: b (8), offset 16: c (4), size 24
struct Empty { }                          // size 8 (no fields)
```

An empty struct is allowed. A struct may refer to itself or another struct/enum declared
later (all type names are collected before fields are laid out); since values are
pointers, recursive types are well-defined. A struct type requiring more than 2 GiB, or
with duplicate field names, or a field of unknown type, is a compile error.

### 3.2 Enum layout

Each enum value is a heap object with a 4-byte **tag** at offset 0 (the variant's
zero-based declaration index) and the payload fields laid out like struct fields
starting at offset 8:

```
enum Shape { Dot, Circle(f64), Box(Rect) }
// tag at 0; Circle payload (f64) at offset 8; Box payload (4-byte Rect pointer) at offset 8
// size = max over variants (rounded up to 8, minimum 8)
```

- An enum must declare at least one variant; variant names and payload fields follow
  the same duplicate/unknown-type rules as structs.
- A unit variant is constructed as `E::Name` or `E::Name()`; a payload variant requires
  exactly as many arguments as it declares.
- **No equality, ordering, arithmetic, printing or `to_str` on structs/enums** in 0.4:
  `==`/`!=` give `operator '==' cannot compare structs (field-wise equality is not
  implemented yet)` (resp. enums), and `print`/`to_str` report the struct/enum type as
  an unsupported value. Match on a field or write a function to inspect/format them.
- Array lengths are resolved at compile time from an integer literal or a top-level
  `i32` constant. Negative lengths, non-`i32` constants, unknown constants, and array
  types requiring more than 2 GiB (`len * slotSize(elem) > 2147483647`) are compile
  errors.
- `void` is not writable as a type. It is the type of statements/calls that produce no
  value (e.g. `print`, assignment, `while`).

## 4. Top-level declarations

### 4.1 Functions

```
fn name(p1: T1, p2: T2) -> Ret needs { Effect } { ... }
```

- Functions may be declared in any order and can call any function in the same file
  (including themselves). Duplicate function names, duplicate parameter names, and
  redefining a builtin are compile errors.
- Without `-> Ret` the function returns nothing (`void`).
- `needs { A, B }` lists the effects the function may use. Known effects are
  `Stdio`, `Host`, `Kernel`, and `Task`. `Task` is used by the bundled `tasks`
  package for Node worker execution. An unknown name is a compile error, for
  example `unknown effect 'X' (known effects: Stdio, Host, Kernel, Task)`.
- The **effect rule**: if a function calls a function that needs effect `E` (including
  builtins such as `print`), the caller must also declare `E`. Otherwise:
  `fn 'f' uses effect 'Stdio' (via 'print') but does not declare it; add needs { Stdio } to its signature`.
  Effects are transitive through the call graph.
- The body is a block. If the function has a return type, the body's tail value is
  returned implicitly; every `return` must carry a value of that type. If the function
  has no return type, `return` must be bare and the body must not produce a value.
- Falling off the end of a value-returning function without producing a value is a
  compile error by type checking of the body (`fn 'f' must return i32, but its body
  produces no value`). Note: the checker does not do control-flow analysis for
  `if cond { return 1 }` without an `else`; such an `if` has type `void`, so it cannot
  be the tail of a value-returning function. Use an `else` or a final expression.
- `main` is the conventional entry point; `romeo run` calls the export named `main`
  with no arguments (the checker does not currently reject a `main` with parameters —
  the host just calls it with none).

### 4.2 Structs

```
struct Point { x: f64, y: f64 }
```

- Top-level only. Fields are `name: type` pairs separated by `,`; a trailing comma is
  allowed; `struct Empty { }` is valid. Duplicate field names are an error
  (`duplicate field 'x' in struct 'P'`).
- A struct name shares one top-level namespace with functions, constants, builtins and
  other types: `duplicate type 'P'` / clashes with a function/const/builtin are errors.
  Type declarations may appear in any order and may be used (including recursively)
  before their declaration.
- Construction: `Point { x: 1.0, y: 2.0 }`. Fields may be written in any order; every
  field must be given exactly once (`missing field 'y' in 'P' literal`, `missing fields
  'y', 'z' in 'P' literal`, `struct 'P' has no field 'z'`, `duplicate field 'x' in 'P'
  literal`), and each value must have exactly the declared field type. Field values are
  evaluated left to right in **source order**.
- Field read: `p.x`; nested: `l.end.x`. Field write: `p.x = v`, `l.end.x = v`.
  Reading or writing a field of a non-struct is an error; compound assignment to a field
  (`p.x += 1`) is rejected with a hint to write `p.x = p.x + 1`.
- `let q = p` copies the pointer: `p` and `q` refer to the same object, so writes through
  one are visible through the other. There is no implicit copy and no value/struct
  identity comparison in 0.4.
- Constructing `P { ... }` where `P` is an enum gives
  `'P' is an enum, not a struct; construct it with P::Variant(...)`; `P::V` where `P` is
  a struct gives `'P' is a struct, not an enum; construct it with P { ... }`.

### 4.3 Enums

```
enum Shape { Dot, Circle(f64), Box(Rect) }
enum Color { Red, Green, Blue }
```

- Top-level only; non-empty; variants separated by `,` with optional trailing comma.
  A variant is either a unit variant or carries payload types in parentheses.
- Constructors: `Shape::Dot`, `Shape::Circle(2.0)`, `Shape::Box(rect)`; a unit variant
  also accepts empty parentheses `Shape::Dot()`. Wrong variant name, wrong argument
  count, or wrong payload type are compile errors (reported with position and the
  expected type).
- Enums can be stored in locals, arrays, struct fields, passed to functions, and
  returned; `match` is the only way to inspect which variant a value holds.

### 4.4 Constants

```
const NAME [: Type] = expr
```

- Only at the top level. A `const` inside a function body is a syntax error
  (`const declarations are only allowed at the top level`).
- Constants are evaluated **in source order** at compile time and may only reference
  constants declared earlier. Forward or self references produce
  `'B' is not a constant (consts can only use literals and constants declared earlier)`.
- Allowed in a constant expression:
  - literals (`i32`, `f64`, `bool`, `str`);
  - references to earlier constants;
  - unary `-` and `!`;
  - binary `+ - * / %`, comparisons, `== !=`, `&& ||` with the same type rules as
    runtime expressions (no short-circuit side effects are possible); string ordering
    (`< <= > >=`) folds by unsigned UTF-8 byte order, exactly as at runtime;
  - `len(s)` where `s` is a string constant;
  - `as` casts with the same rules as runtime casts (i32↔f64, scalar identity).
- **Not allowed** in a constant expression: calls to user functions, `to_str` (its
  output is host-formatted and must not be baked in by the compiler), `if`, array
  literals, indexing, loop/assignment expressions.
- Arithmetic uses the same semantics as runtime: `i32` wraps modulo 2³²; `f64` follows
  IEEE-754 (`1.0 / 0.0` is `Infinity`, `0.0 / 0.0` is `NaN`). Integer `/` or `%` by
  zero is a **compile error** in a constant, as is `-2147483648 / -1`
  (`integer overflow in constant expression (-2147483648 / -1)`).
- The optional type annotation is checked by exact type: `const N: i32 = 1.5` is an
  error. There are no implicit conversions, so `const X: f64 = 3` is also an error;
  write `3.0` or `3 as f64`.
- A reference to a constant is replaced by its value wherever it is used (constant
  folding). Constants have no runtime storage. They may be used as array lengths,
  repetition counts, `for` bounds, and in any expression position.
- A constant's type may be `i32`, `f64`, `bool` or `str`. Constants of array type are
  not supported.
- `const` names share the top-level namespace with functions and builtins: redefining a
  builtin, a duplicate constant, or a clash with a function name is an error.

### 4.5 Generic functions (0.5)

```
fn max<T>(a: T, b: T) -> T { if a > b { a } else { b } }
```

- A function declaration may list type parameters after its name: `fn name<T, U>(...)`.
  Type parameters may appear anywhere in parameter types, return types and array element
  types (`[T; 3]`, `[T; N]` with a constant `N`), including nested arrays.
- **Type arguments are inferred** from the value arguments at each call site. There is
  no explicit `f<i32>(x)` syntax: `f<i32>` would be ambiguous with less-than, and the
  grammar deliberately omits it.
- A call `max(3, 7)` binds `T = i32` and `max(2.5, 1.5)` binds `T = f64`. Two arguments
  of the same parameter type must agree: `f(1, "a")` for `f<T>(x: T, y: T)` reports
  `argument 2 of 'f' must be i32, found str`.
- **Monomorphisation.** Each distinct type-argument combination is a separate
  compilation instance, named internally `max<i32>`, `max<f64>`, … The instance clones
  the template body, substitutes the concrete types, and is fully type-checked and
  effect-checked as its own function. The Wasm backend emits one function per instance;
  there are no runtime type parameters and no overhead at the call site.
- The same instantiation requested twice is reused. A program may create at most **256**
  instances; exceeding the limit is a compile error (`generic instantiation limit (256)
  exceeded …`), which stops unbounded type-changing recursion at compile time.
- Generic functions may call other generic functions and themselves recursively;
  effects (`needs { ... }`) are declared on the template and enforced per instance.
- Errors inside a template body are reported with the template name (`fn 'f' …`), not
  the internal instance name. Every type parameter must appear in at least one parameter
  type (`type parameter 'T' of 'f' must appear in a parameter type`), type parameter
  names must be unique, and a type parameter may not shadow a declared struct/enum name.
- `main` cannot have type parameters.
- **Not supported in 0.5:** type parameters on `struct` or `enum` declarations (so
  `Option<T>`, `Result<T, E>`, `List<T>` cannot yet be written in Romeo), trait/interface
  constraints, associated types, and explicit type arguments at call sites. A generic
  body may only use operations that type-check for the concrete types it is actually
  instantiated with.
- Generic templates are not exported from the module; their instances are exported
  under names such as `max<i32>`.

### 4.6 Generic data types (0.5)

```
struct Box<T> { value: T }
enum Option<T> { None, Some(T) }
enum Result<T, E> { Ok(T), Err(E) }
enum List<T> { Nil, Cons(T, List<T>) }
```

- `struct` and `enum` declarations may list type parameters after the name. Type
  parameters may appear in field types, variant payload types, array element/length
  positions (`[T; 3]`, `[T; N]`) and inside other generic type arguments (`Box<Option<T>>`).
- A type parameter must be unique, must not shadow a declared struct/enum name, and must
  appear in at least one field type (struct) or variant field type (enum):
  `type parameter 'T' of struct 'Bad' must appear in at least one field type`.
- Using a generic type requires its full type argument list: `Option<i32>`; the wrong
  count is an error (`type 'Option' expects 1 type argument, found 2`), and passing type
  arguments to a non-generic type is an error (`type 'P' is not generic and takes no type
  arguments`).
- **Monomorphisation.** Each distinct type-argument combination creates one concrete
  type, named `Option<i32>`, `Box<Option<i32>>`, … with its own field/variant layout
  computed from the substituted field types (same layout rules as §3.1–§3.2). Instances
  are cached, and recursive generic types (a field or payload that refers back to the
  same instantiation) are well-defined because structs and enums are pointers. The
  number of type instances per program is capped at 256.
- **Construction.**
  - Struct literal: `Box { value: 42 }` infers `Box<i32>` from the field values. Each
    field value is unified with the template's raw field type for that parameter type;
    a conflict reports the concrete type (`field 'b' of 'Two' must be i32, found str`).
    An expected type (such as `let b: Box<Option<i32>> = ...`) also supplies field
    expected types, so `Box { value: Option::None }` works with an annotation.
  - Enum constructor: `Option::Some(10)` infers type arguments from the payload;
    `Result::Err("e")` leaves `T` open until an expected type fills it. Nullary or
    partially covered variants can also be written with explicit type arguments:
    `Option::<i32>::None`, `Result::<i32, str>::Err("bad")`.
  - **Expected types** come from: `let x: T = ...` annotations, assignments (`x = ...`),
    `return` and function body tails (the declared return type), struct literal fields,
    array literal elements (from the annotation or from the first element), `if`/`else`
    branches, `match` arm bodies, and the declared return type of a generic function
    call (`let x: Option<i32> = none()`). They only infer type arguments; they never
    convert values or relax type checking.
  - If a type parameter cannot be inferred, the error explains both fixes:
    `cannot infer type parameter 'T' for 'Option::None'; add a type annotation or write
    Option::<...>::None`.
- **Patterns.** `match` patterns name the generic enum without arguments
  (`Option::Some(v)`, `Option::None`); the concrete type comes from the matched value.
  A pattern whose enum base does not match the value's type reports
  `enum pattern 'Option::Some' needs a value of type Option<...>, but the value being
  matched has type i32`. Exhaustiveness works over the concrete instantiation's variants:
  `match on Option<i32> is not exhaustive; missing: None`.
- Generic functions may take and return generic types (`fn unwrap_or<T>(opt: Option<T>,
  fallback: T) -> T`); calling with a mismatched instantiation reports the concrete type
  (`argument 1 of 'f' must be Option<i32>, found Option<str>`). Matching lets the
  concrete payload types be bound in the arm (`Result::Some(v)` gives `v: i32` for
  `Option<i32>`).
- **Not supported in 0.5:** trait/interface constraints, associated types, explicit
  type arguments at function call sites, and constructor calls in `const` expressions.
  A generic body is checked separately for each concrete instantiation, so operations
  inside it must type-check for the types it is actually used with.

### 4.7 Traits, impl blocks and bounds (0.5)

```
trait Shape {
  fn area(self) -> f64
  fn name(self) -> str
}

impl Shape for Circle {
  fn area(self) -> f64 { 3.14159 * self.r * self.r }
  fn name(self) -> str { "circle" }
}

fn describe<T: Shape>(s: T) -> str { s.name() }
```

- A `trait` declares method signatures only. Every trait method starts with a `self`
  receiver parameter (no type) and may take further typed parameters and a return type
  (`void` when omitted). Traits have no type parameters, no method type parameters, no
  default bodies, no `needs` clause and no supertraits; a trait with no methods is a
  valid marker trait.
- An `impl Trait for Type` block supplies one method per trait method. `Type` is a
  concrete type: a primitive (`i32`, `f64`, `bool`, `str`), a struct/enum, or a concrete
  generic instance such as `Box<i32>` (not a type parameter). Each impl method must
  start with `self`; its remaining parameters and return type must match the trait
  signature exactly (`sameType`), with no missing or extra methods. Impl methods may
  declare `needs { ... }`; the effect is checked at every call. Each trait can be
  implemented at most once per type.
- **Method calls** `recv.name(args...)`: the receiver type is known statically, so the
  checker finds the single impl of some trait for that type with method `name` and
  rewrites the call to a direct call of the internal impl function with the receiver as
  the first argument. There are no vtables, type tags or runtime lookups. If no method
  matches, the error suggests the closest method name for that type; if two traits
  define the same method name for one type, the call is rejected as ambiguous:
  `method 'f' is ambiguous for type 'P'; implemented by traits 'A' and 'B'`.
- **Bounds** on generic function type parameters: `fn f<T: A + B>(x: T)`. A bound must
  name a declared trait; duplicates are rejected. When a generic call's type arguments
  are inferred, each concrete type argument must implement every bounded trait, or the
  call fails: `type 'Circle' does not implement trait 'Show' (required by type
  parameter 'T' of 'describe')`. Inside the body the type parameter has only the
  operations implied by its concrete instantiations; there is no trait-based member
  checking before instantiation (the body is checked per instance, §4.5).
- Inside an impl method, `self` has the impl target type and can read/write fields and
  call other methods. Method arguments are checked and may carry expected types.
- **Not supported in 0.5:** trait objects/`dyn` (no dynamic dispatch), generic traits
  or generic impls, default method bodies, associated types/functions, explicit type
  arguments at generic call sites.

## 5. Statements and blocks

A block `{ ... }` contains zero or more statements followed by an optional tail
expression. If a tail expression is present, the block's value is that expression;
otherwise the block is `void`.

Statements:

| Form | Meaning |
| --- | --- |
| `let x [: T] = e` | new mutable binding; `e` must not be `void`; if `T` is given, the value's type must equal `T` exactly |
| `x = e`, `x += e`, `x -= e`, `x *= e`, `x /= e`, `x %= e` | assignment / compound assignment to an existing binding in scope |
| `a[i] = e` | assign to an array element (bounds-checked at runtime) |
| `p.x = e` | assign to a struct field (`p.x` may be a nested field chain; the left side must be a struct value) |
| `while cond { body }` | loop while `cond` is `bool`; body must be `void` |
| `for i in a..b { body }` / `for i in a..=b { body }` | counted loop; `a`, `b` are `i32`; body must be `void` |
| `for x in arr { body }` | array element iteration; `arr` has type `[T; N]`; `x: T` is a fresh binding each iteration; body must be `void` |
| `break` / `continue` | leave / advance the innermost enclosing `while` or `for` |
| `return [e]` | leave the current function |
| `f(...)`, `if ...` or `match ...` as a statement | allowed; a non-`void` expression statement is an error (`unused <type> value`) |

Rules:

- **Shadowing** is allowed: an inner `let` (or a `for` loop variable) hides an outer
  binding of the same name until the end of the block; the outer binding is unchanged
  afterwards. Declaring `let x` twice in the *same* block is allowed and simply
  rebinds the name in that scope.
- Every binding is **mutable**; there is no `let mut`.
- Assigning to an undeclared name is `unknown variable 'x' (declare it with let)`.
- A binding or assignment from a `void` expression is an error.
- A bare expression in non-tail statement position is only accepted if it is a call, an
  `if` or a `match`; otherwise: `only a call, if or match can be a statement here; did
  you mean to assign or return this value?` (and the checker reports a non-void match
  used as a statement as `unused <type> value; only calls, if-expressions and
  match-expressions can stand alone as statements`).
- A `match` used as a statement must produce `void` in every arm (or be the last
  expression of a block). A value-producing `match` can be the block's tail, a `let`
  initialiser, a call argument, an operand, and so on.
- Compound assignment operand rules (the left side must be an existing variable; the
  right side is evaluated once after reading the old value):
  - `+=`: `i32+i32`, `f64+f64`, `str+str` (concatenation);
  - `-=`, `*=`, `/=`: `i32` or `f64`;
  - `%=`: `i32` only;
  - mismatches are compile errors, e.g.
    `cannot apply '+=' to i32 and f64 (it needs two i32 or f64 or str values of the same type)`.
  - Compound assignment to an array element (`a[i] += e`) is not supported; the parser
    reports `compound assignment to an array element is not supported; write a[i] = a[i] + ... instead`.
  - Compound assignment to a struct field (`p.x += e`) is not supported; the parser
    reports `compound assignment to a struct field is not supported; write p.x = p.x + ... instead`.
  - Out-of-range `f64` compound results follow IEEE-754; integer wrap semantics apply
    as for binary operators.

### 5.1 `for` loops and `break`/`continue`

- `for i in a..b` iterates `i = a, a+1, ..., b-1`; `a..=b` iterates through `b`
  inclusive. If `a >= b` (exclusive) or `a > b` (inclusive) the body never runs.
- `a` and `b` are evaluated **once**, in that order, before the first iteration; both
  must be `i32`.
- The loop variable is a new mutable `i32` binding scoped to the loop (including its
  body and the hidden increment), shadowing any outer variable of that name. It is not
  visible after the loop. Assigning to the loop variable is allowed but only affects
  that local counter; the increment always adds 1 at the end of each iteration.
- `break` exits the innermost `while`/`for`; `continue` jumps to the next iteration.
  In a `for` loop, `continue` still performs the increment and condition test. In a
  `while` loop, `continue` jumps to the condition.
- `break`/`continue` outside any loop is a compile error:
  `'break' can only be used inside a while or for loop`.
- Both loops' bodies must not produce a value: `a for body must not produce a value
  (found <type>)`; same for `while`.
### 5.2 Array element iteration: `for x in arr`

- `for x in arr { body }` iterates over the elements of an array in index order
  `0 .. N-1`. The iterable expression is evaluated **once** before the first iteration;
  its type must be an array `[T; N]`, otherwise:
  `for-in loop needs an array, found i32` (or whatever non-array type it has).
- `N` is the array type's compile-time length. The loop reads `arr[0]`, `arr[1]`, ...,
  `arr[N-1]` directly; it needs no per-element bounds check because every index is
  statically in range. The loop variable `x` has type `T`.
- **Element copy, not a reference to the slot:** at the start of each iteration the
  current element is loaded into a fresh local `x` bound for that iteration. For scalar
  elements `x` is a copy of the value; for `str`, arrays, structs and enums it is a copy
  of the pointer, so mutating an object through `x` is visible through aliases as usual,
  but assigning to `x` itself never writes back to the array. Reading `arr[i]` in the
  body sees the current contents of the array (including changes made earlier in the
  same or an earlier iteration); the already-loaded `x` is unaffected.
- `x` is mutable and scoped to the loop (including the body), may shadow an outer
  binding of the same name, and does not exist after the loop. It is rebound afresh on
  every iteration. The iterable is a hidden temporary and cannot be assigned.
- The body must produce no value: `a for-in body must not produce a value (found i32)`.
  `break`, `continue` and `return` work as in other loops; `continue` proceeds to the
  next element; `break` exits the loop; `return` leaves the function.
- `for-in` does not iterate strings, ranges given as values, or arbitrary iterators, and
  there is no index variable. Use `for i in 0..len(a)` when the index is needed, or
  `for c in 0..len(s)` to visit string bytes.

## 6. Expressions

### 6.1 Precedence (loosest to tightest)

1. `||` — `bool`, short-circuit
2. `&&` — `bool`, short-circuit
3. `==` `!=` — operands must have the same type: `i32`, `f64`, `bool` or `str`
   (array, struct and enum operands are compile errors in 0.4)
4. `<` `<=` `>` `>=` — two `i32`, two `f64`, or two `str` → `bool`
5. `+` `-` — two `i32`, two `f64`, or two `str` (`+` only)
6. `*` `/` `%` — two `i32` or two `f64` for `* /`; `%` is `i32` only
7. unary `-` (i32/f64), `!` (bool)
8. postfix `e[i]`, `e.x`, `e as T` (left to right: `a[i].x`, `p.rows[i]`, `s[0]`, `x as f64`)
9. primaries: literals, variables, calls, `( e )`, `if`, `match`, array literals,
   struct literals, enum constructors

Notes:

- `as` binds tighter than unary `-`: `-3000000000.0 as i32` parses as
  `-(3000000000.0 as i32)` = `-2147483647`. Parenthesise: `(-3000000000.0) as i32`.
- `==`/`!=` on `str` compares bytes. `< <= > >=` on `str` compares bytes as unsigned
  values lexicographically (`0..255`), with a proper prefix ordering before the longer
  string, e.g. `"a" < "aa" < "b"`, and `"Z" < "a"`. Non-ASCII text therefore compares by
  UTF-8 encoding, not by locale or code point. Floats compare with IEEE rules
  (`NaN != NaN` is true). Booleans compare by value. Mixing `str` with a non-`str` in an
  ordering comparison is an error: `operator '<' expects two i32, two f64 or two str
  operands, found str and i32`.
- Division `/` on `i32` truncates toward zero (`-7 / 2 == -3`); `%` has the sign of the
  dividend (`-7 % 2 == -1`). Division or remainder by zero traps at runtime.
- `i32` arithmetic wraps (two's complement, modulo 2³²); no overflow trap.
- Mixed numeric operands are always errors; use `as`.
- Function arguments are evaluated left to right. Calls to user functions require the
  exact parameter type and count. Struct literal fields, enum constructor arguments
  and `match` arm bodies follow the same left-to-right evaluation.
- `match` is an expression (see §6.5), so it can appear anywhere an expression can,
  including as a call argument and nested inside another `match`.

### 6.2 `if`

`if cond { ... } [else { ... } | else if ...]`

- `cond` must be `bool`.
- As an expression: both branches must produce a value of the same type. Without
  `else`, the expression has type `void`.
- One branch producing a value and the other producing none is an error.
- As a statement, the branches must be `void` (or an unused value is an error).

### 6.3 Arrays

- **Type syntax:** `[T; N]`, e.g. `[i32; 4]`, `[[f64; 2]; 3]`. `N` is an integer
  literal or a top-level `i32` constant.
- **Literal:** `[e1, e2, ..., eN]` (trailing comma allowed) has type `[T; N]` where `T`
  is the common type of the elements; all elements must have the same type. Empty `[]`
  is rejected.
- **Repetition:** `[value; count]` evaluates `value` **once**, then produces an array of
  `count` copies. `count` is an integer literal or an `i32` constant.
- **Length:** `len(a)` for an array is a compile-time constant of type `i32`.
- **Indexing:** `a[i]` reads element `i`; `a[i] = v` writes it. `i` must be `i32`. The
  index is bounds-checked at runtime with an unsigned comparison, so both `i < 0` and
  `i >= N` fail. `s[i]` on a string is also allowed (returning a byte), but assigning to
  a string index is rejected at compile time; see §6.6. On failure the host throws
  `index out of bounds: the length is <N> but the index is <i>` (CLI exit code 1;
  output already printed is kept). `a[i]` may be chained: `rows[i][j]`.
- **Reference semantics:** arrays are heap-allocated and copied **by pointer**.
  Assigning an array (`let b = a`), passing it to a function, or returning it shares
  the same storage; a mutation through one alias is visible through every alias.
  There is no copy constructor in 0.4.
- **Equality / printing:** not supported. `a == b` is a compile error
  (`operator '==' cannot compare arrays (element-wise equality is not implemented yet)`);
  arrays are not printable and cannot be passed to `to_str`.
- **Allocation:** every evaluation of an array literal / repetition allocates fresh
  memory from the bump allocator; nothing is freed (see §8).
- Arrays may be used as array elements (nested arrays), function parameters, return
  types, and local variables. They cannot be `const` values.
- `slotSize(T)` slots are laid out contiguously and naturally aligned (8 bytes for
  `f64`, 4 otherwise).

### 6.4 Casts — `e as T`

Allowed conversions:

| From → To | Semantics | Wasm operation |
| --- | --- | --- |
| `i32 → f64` | exact widening | `f64.convert_i32_s` |
| `f64 → i32` | **saturating** truncation toward zero; NaN → 0; values ≥ 2147483647 → 2147483647; values ≤ −2147483648 → −2147483648 | `i32.trunc_sat_f64_s` |
| `T → T` for scalar `T ∈ {i32, f64, bool, str}` | identity (no code) | — |

Everything else (including arrays, `bool → i32`, `str → i32`, `i32 → bool`, etc.) is a
compile error: `cannot cast X to Y (allowed: i32 <-> f64, or a scalar to itself)`.
Casts are postfix and chain left-to-right: `x as f64 as i32`. Explicit only.

### 6.5 `match` and patterns

```
match value {
  pattern => body,
  pattern => { statements; tail },
  _ => fallback,
}
```

- The scrutinee is evaluated **exactly once**, before any arm is tested. Arms are tried
  in source order; the first arm whose pattern matches runs, and the match yields that
  arm's body value. Unreachable arms are allowed (not diagnosed). The scrutinee cannot
  be `void` (`cannot match on a void expression`).
- All arms must produce the same type, or all must be `void`:
  `match arms have different types: i32 and bool`,
  `match arms must all produce a value or all produce nothing (first arm: i32, this
  arm: void)`.
- A `match` with no arms is rejected (`match must have at least one arm`).

Patterns in 0.4:

| Pattern | Matches | Bindings |
| --- | --- | --- |
| `_` | anything | none |
| `name` | anything, binding the whole value | `name` |
| `INT` / `-INT` | equal `i32` value | none |
| `FLOAT` / `-FLOAT` | equal `f64` value (IEEE equality, so `NaN` never matches a literal) | none |
| `"text"` | `str` with equal bytes | none |
| `true` / `false` | that `bool` value | none |
| `E::Variant` / `E::Variant(p1, ...)` | a value of enum `E` with tag `Variant`, whose payload subpatterns match | bindings of subpatterns |

- A literal or enum pattern must have the same type as the scrutinee (`match pattern
  has type B, but the value being matched has type A`); an unknown enum or variant in a
  pattern is an error; a payload pattern's arity must match the variant's payload.
- Bindings in nested patterns are local to the arm, may shadow outer names, and must be
  unique within one pattern (`duplicate binding 'v' in match pattern`). A single binding
  at the top level (`x => ...`) matches and binds the whole scrutinee.
- Nested enum patterns (`Wrap::W(Opt::Some(n))`) are allowed and work at runtime.
- **Exhaustiveness** is checked syntactically; there is no unreachable-arm analysis:
  - A top-level wildcard or binding arm makes the match exhaustive for any type.
  - A `bool` match is exhaustive if both `true` and `false` arms (or a wildcard/binding)
    are present. Missing: `match on bool is not exhaustive; missing: false`.
  - An enum match is exhaustive if every declared variant has at least one arm whose
    pattern is `E::Variant(...)` with the right arity and whose **subpatterns are all
    irrefutable** (only `_` or bindings, no nested enum patterns or literals), or if a
    wildcard/binding arm is present. Several arms that each match one payload value do
    not combine: `enum E { A(i32), B }` needs an `E::A(_)`-style irrefutable arm or a
    wildcard. Missing variants are listed:
    `match on E is not exhaustive; missing: B, C`. (Consequence: a nested enum pattern
    such as `Wrap::W(Opt::Some(n))` is useful for matching a specific case, but a
    following `Wrap::W(_)` arm is still required to satisfy this simple rule.)
  - All other scrutinee types (`i32`, `f64`, `str`, structs, arrays) require a wildcard
    or binding arm: `match on i32 is not exhaustive; add a wildcard arm '_ => ...'`.
- Struct patterns (`P { x }`) are not supported: the parser reports `struct patterns are
  not supported yet; match on a field or use a wildcard`. There are no `|` alternatives
  and no guards in 0.4.

### 6.6 Strings and bytes

A `str` value is an immutable pointer to `[len: i32 LE][bytes]`, where `len` is the
number of bytes and the bytes are UTF-8 for string literals and for strings produced by
`to_str`. `len(s)` returns that byte length. Strings may contain `\0`. There is no
character type; all operations below work on bytes.

**Indexing — `s[i]`**

- `s` must be `str` and `i` must be `i32` (`string index must be i32, found f64`).
  Indexing a non-indexable value reports
  `cannot index a value of type i32 (only arrays and strings can be indexed)`.
- `s` is evaluated once, then `i` is evaluated once. The length is loaded from the
  string header and `i` is checked with one unsigned comparison (`i >=u len`), so
  negative indexes fail too. On failure the host `out_of_bounds(i, len)` import throws
  `index out of bounds: the length is L but the index is I` (CLI exit code 1; output
  printed so far is kept); no byte is loaded. Otherwise the result is the byte at
  `s[i]` as an `i32` in `0..255` (unsigned, never sign-extended).
- For ASCII this is the character code; for multi-byte UTF-8 it is one byte of the
  encoding, so `len("é") == 2` and `"é"[0]` is `0xC3` (195). Iterate bytes with
  `for i in 0..len(s)`.
- **Strings are immutable.** `s[i] = v` is parsed so it gets a clear error and is
  always rejected at compile time:
  `cannot assign to a string index: strings are immutable`. There are no mutable string
  buffers in 0.4; build a new string with `+` or `slice`.

**Equality and ordering**

- `==` and `!=` compare byte-for-byte (the `__eq` runtime helper).
- `< <= > >=` compare bytes lexicographically using unsigned byte values; if one string
  is a prefix of the other, the shorter string is smaller; equal strings compare equal.
  At runtime this calls the host `str_cmp` import (returning -1, 0 or 1) and compares the
  result with 0; constant string comparisons are folded at compile time with the same
  rule. Locale, case and Unicode normalization are not considered.

**String helper builtins** (all pure: they add no effect requirement)

| Call | Result | Semantics |
| --- | --- | --- |
| `contains(s, sub)` | `bool` | `true` iff byte sequence `sub` occurs in `s`; `contains(s, "")` is `true` |
| `starts_with(s, prefix)` | `bool` | `true` iff `s` begins with `prefix`; any `starts_with(s, "")` is `true` |
| `ends_with(s, suffix)` | `bool` | `true` iff `s` ends with `suffix`; any `ends_with(s, "")` is `true` |
| `index_of(s, sub)` | `i32` | first byte index (0-based) where `sub` occurs, or `-1`; `index_of(s, "")` is `0` |
| `slice(s, start, end)` | `str` | a **new** string containing bytes `start .. end-1` (half-open `[start, end)`); `slice(s, i, i)` is `""` |

- Both arguments of `contains`, `starts_with`, `ends_with` and `index_of` must be `str`;
  `slice` takes `(str, i32, i32)`. Wrong arity or type is a compile error:
  `contains expects 2 arguments, found 1`, `argument 2 of 'slice' must be i32, found str`.
  There are no named or optional arguments.
- Arguments are evaluated left to right (`s` first, then `sub`, or `s`, `start`, `end`),
  each exactly once. Matching is on raw bytes with no UTF-8 assumptions; an empty
  needle is found at position 0.
- `slice` checks `0 <= start <= end <= len(s)`; start/end are `i32` values (negative
  values are out of range). An invalid range throws the host error
  `slice out of bounds: start S, end E, length L` (CLI exit code 1, prior output kept)
  and allocates nothing. A valid slice allocates a fresh string (header + bytes) via
  `__alloc` on every call; it is never freed in 0.4. The result keeps the exact bytes,
  so slicing in the middle of a UTF-8 sequence yields a string with invalid UTF-8;
  `len` and all byte operations still work on it, and the host's UTF-8 decoder prints
  malformed bytes as U+FFFD.
- Example: `slice("abcdef", 2, 5) == "cde"`, `index_of("banana", "na") == 2`,
  `contains("banana", "nan") == true`, `ends_with("banana", "na") == true`.

### 6.7 Struct and enum expressions (worked example)

```romeo
struct Point { x: f64, y: f64 }
enum Shape { Dot, Circle(f64), Box(Point) }

fn area(s: Shape) -> f64 {
    match s {
        Shape::Dot => 0.0,
        Shape::Circle(r) => 3.14159 * r * r,
        Shape::Box(p) => p.x * p.y,
    }
}
```

`s` is a pointer; `Shape::Circle(2.0)` allocates one object with tag 1 and the `f64`
payload; `Shape::Box(p)` allocates an object holding the pointer `p`. See
`examples/shapes.romeo`.

## 7. Builtins

| Builtin | Signature | Effects | Notes |
| --- | --- | --- | --- |
| `print` | `(i32 \| f64 \| bool \| str) -> void` | `Stdio` | writes value + `\n` |
| `len` | `(str) -> i32` or `([T; N]) -> i32` | none | string length in **bytes**; array length is a compile-time constant |
| `to_str` | `(i32 \| f64 \| bool \| str) -> str` | none | `str` returns itself; numbers/booleans are formatted by the **host** (`f64` follows JavaScript `String(n)`, so `2.0` becomes `2`) |
| `contains` | `(str, str) -> bool` | none | byte substring test; `contains(s, "")` is `true` |
| `starts_with` | `(str, str) -> bool` | none | byte prefix test; `starts_with(s, "")` is `true` |
| `ends_with` | `(str, str) -> bool` | none | byte suffix test; `ends_with(s, "")` is `true` |
| `index_of` | `(str, str) -> i32` | none | first byte index of the substring, or `-1`; empty substring gives `0` |
| `slice` | `(str, i32, i32) -> str` | none | half-open byte range `[start, end)`; new string; invalid range is a host error (see §6.6) |

- Builtins are not first-class values and cannot be redefined.
- The five string helpers are implemented by the host imports `str_contains`,
  `str_starts_with`, `str_ends_with`, `str_index_of` and `str_slice`; `str_cmp` serves
  string ordering. They only read the module's memory (`str_slice` allocates its result
  through the exported `__alloc`), so they add no authority beyond `Stdio`; `slice` can
  fail with a host error, like an out-of-bounds index.
- `print` and `to_str` reject arrays, structs and enums at compile time, e.g.
  `print expects i32, f64, bool or str, found P` for a struct `P`.

## 8. Runtime semantics, errors and limits

- **Module start:** compiling produces a standalone WebAssembly module with imports
  from `env` (see ABI in `ROMEO_ARCHITECTURE.md` §3). The host instantiates it and calls
  `main` (or the `--fn` export). All functions are exported.
- **Runtime traps** — integer division/remainder by zero, and allocation failure
  (`memory.grow` returns -1). Reported by the CLI as `runtime trap: ...` with exit
  code 1; the playground shows the message and keeps prior output.
- **Host-reported errors** — an array or string index out of bounds throws a normal host
  `Error` from the `env.out_of_bounds` import; a `slice` with an invalid byte range
  throws one from `env.str_slice`. The CLI prints `romeo: index out of bounds: the length
  is … but the index is …` or `romeo: slice out of bounds: start …, end …, length …` and
  exits 1. (These are not `WebAssembly.RuntimeError`; hosts embedding `run()` receive a
  plain `Error`.)
- **Memory model:** all runtime values live either in wasm locals/params or in
  linear memory. Linear memory holds static string literals (from byte 16, 4-byte
  aligned) and bump-allocated strings, arrays, struct objects and enum objects
  (layouts in §3.1–3.2). `__alloc` rounds to 8 bytes and grows
  memory one 64 KiB page at a time; memory starts at 16 pages (1 MiB). For functions
  whose parameters and return are scalar, the compiler saves and restores the heap
  pointer around the call, reclaiming temporary allocations. Such functions cannot
  receive or return a heap reference, and any caller of a host-callback function is
  excluded from reclamation. Functions with heap-reference parameters or returns still
  use the non-reclaiming bump allocator, so long-lived allocations may grow memory.
- **Integer overflow** wraps silently (documented, defined).
- **Float behavior** is IEEE-754: `Infinity`, `-Infinity`, `NaN` exist; no float
  exceptions.
- **Determinism:** evaluation order within an expression is left-to-right for binary
  operators and calls. `&&`/`||` short-circuit. Condition, range bounds, iterable
  expressions and repeat counts are each evaluated exactly once. String ordering and
  the string helper builtins are pure functions of the string bytes.

### 8.1 Implemented language omissions in 1.0.0

- Character/code-point/grapheme-aware operations, case conversion, normalization,
  splitting/joining, trimming, formatting, replacing, searching from an offset, and
  mutable strings/string builders. Strings are indexed, compared and searched by byte.
- Iterating strings or arbitrary iterators with `for-in` (only arrays; use an index loop
  for strings), and returning/breaking out of a `for-in` with an index variable.
- Trait objects / dynamic dispatch, generic traits or generic impls, trait inheritance,
  default method bodies, associated types, explicit type arguments at function call
  sites (only enum constructors accept `Name::<...>::Variant`), tuples, associated
  functions without `self`, closures/function values, function types.
- Struct/enum equality or ordering, `print`/`to_str` of structs/enums, struct
  patterns, `match` alternatives (`|`) and guards, unreachable-arm analysis, and
  combining several refutable payload arms into one exhaustive variant cover.
- Copying a struct/enum by value (all copies share the object), and compound field
  assignment (`p.x += 1`).
- `const` of struct/enum/array type (constants stay scalar), and `match`/constructors
  inside constant expressions.
- Dynamic lists/maps, array slices, array copying, array `==`, iterators/generators.
- Nested modules and arbitrary import paths (the project loader supports `use "package"`);
  user-defined effects and `Fs`/`Net` effects.
- `Result`/`Option`, `?`, exceptions, recoverable parse functions, `panic`.
- General memory reclamation (GC, regions, reference counting); scalar-only function
  frames can reclaim temporary allocations as documented in §8.
- Source maps, formatter, linter, REPL, source-level debugger. Romeo has a limited LSP
  and incremental check cache; neither changes the language semantics.
- Native (x86-64/ARM64/RISC-V), WASI, GPU or C/LLVM backends (the CLI runs wasm in
  Node/Bun via `WebAssembly`; the browser playground does the same), and translation
  frontends from other languages.
- General async functions/`await`, browser worker execution, arbitrary Wasm task
  signatures, shared memory between tasks, and language-level task scopes. The Node
  `tasks` package supports isolated workers for scalar `i32`, `f64`, `bool`, and
  `str` arguments/results (plus `void` results); see `ROMEO_CONCURRENCY.md`.
- A typed IR, control-flow optimizer, dead-code elimination, coverage-guided fuzzing,
  or a reference interpreter. Deterministic syntax fuzzing and differential tests for
  the arithmetic folder are implemented as described below.
- `let mut` / immutability-by-default; overloading; operator overloading.
- `int` literals outside `i32`; exponent float syntax.

### 8.2 Compiler optimization and verification

The normal Wasm emitter enables a conservative literal folder. It folds expression
trees made only from integer, finite floating-point, or boolean literals using
`+`, `-`, `*`, unary `-`/`!`, equality, and numeric comparisons. Integer results
wrap modulo 2^32, matching runtime semantics. Division and remainder are not
folded, so division-by-zero traps stay observable. Calls, variables, allocations,
and host effects are never evaluated by this pass. The emitter can disable folding with `emitWasm(...,
{ foldConstants: false })` for differential tests.

`npm run fuzz -- --seed N --cases N` performs deterministic source mutation and
checks that malformed source produces diagnostics rather than crashing the
compiler, and that successful output validates as Wasm. This is a bounded
robustness fuzzer, not coverage-guided fuzzing. `node --test` runs the fixed-seed
fuzz regression test. `npm run bench:fold` compares Wasm byte size and repeated
runtime measurements with folding enabled and disabled; it uses one synthetic
integer-loop workload, so its timings are evidence for that workload only.

The compiler still has no typed IR, control-flow optimizer, dead-code
elimination, or bounds-check elimination. Future optimizer passes need
differential tests against an unoptimized baseline and measurements on multiple
representative workloads before they are enabled by default.

## 9. Diagnostic format

Compile errors are `line:col: message` (1-based line and column of the offending token
or node). Some messages end with `; did you mean 'name'?` when a declared name is within
edit distance 2 of the unknown one. With `--json`, the CLI writes one JSON object on
stdout instead: `{ ok, command, file, errors: [{ code, severity, message, line, col, context, suggestion }] }` on a compile
(`line`, `col`, `message` are unchanged from 0.5.0; `code` is a stable identifier from
`DIAGNOSTIC_CODES`, `severity` is `error`, `context` includes `stage`, and `suggestion`
is the name from `did you mean ...?` or `null`)
error (line/col are `null` when the error has no position), `{ ok: true, ... }` on
success, and for `run --json` the captured program output and an `error: { kind,
message }` object when execution fails (exit code 1). The compiler collects multiple errors where it can continue safely (for
example, several errors in one function body); const evaluation and type resolution
report their own errors. CLI `check`/`run`/`build` print all of them to stderr and exit
1 without producing wasm.

Examples of stable messages (asserted by the test suite):

```
2:5: fn 'main' uses effect 'Stdio' (via 'print') but does not declare it; add needs { Stdio } to its signature
1:1: expected 'fn', 'const', 'struct', 'enum', 'trait' or 'impl' at the top level, found 'let'
1:20: array length cannot be negative (-1)
2:12: operator '==' cannot compare arrays (element-wise equality is not implemented yet)
2:7: compound assignment to an array element is not supported; write a[i] = a[i] + ... instead
2:20: fn 'f' returns [i32; 2], but its body has type [i32; 3]
3:36: expected ',' or '}' in struct literal, found 'y'
5:5: struct 'P' has no field 'z'
6:5: match on E is not exhaustive; missing: C
7:9: match pattern has type i32, but the value being matched has type bool
8:9: variant 'A' of enum 'E' expects 2 values, found 1
9:9: struct patterns are not supported yet; match on a field or use a wildcard
2:2: cannot assign to a string index: strings are immutable
2:3: string index must be i32, found f64
1:19: for-in loop needs an array, found i32
2:16: a for-in body must not produce a value (found i32)
1:22: operator '<' expects two i32, two f64 or two str operands, found str and i32
1:21: expected '..', '..=' or '{' after the for-in expression, found 'b'
```

Runtime (host) errors shown by the CLI with exit code 1:

```
romeo: index out of bounds: the length is 3 but the index is 3
romeo: slice out of bounds: start -1, end 2, length 5
```

## 10. Version history of the language surface

- **0.1** — `i32`, `f64`, `bool`, `str`; functions with `needs { Stdio }`; `let`,
  assignment, `while`, `if`/`else`, `return`; `print`, `len(str)`, `to_str`; CLI
  `run`/`build`/`check`/`version`; playground; 77 tests; 8 examples.
- **0.2** — top-level `const` with constant folding; fixed-size arrays `[T; N]` with
  literals, repetition, bounds-checked indexing and element assignment (reference
  semantics); `for i in a..b` / `a..=b`; `break`/`continue`; compound assignment
  `+= -= *= /= %=`; explicit `as` casts with saturating `f64 → i32`; `len` on arrays;
  negative `INT_MIN` literal; new `env.out_of_bounds` host import; 146 tests;
  10 examples; this spec.
- **0.3** — named `struct` types with field access/assignment and heap layout; `enum`
  types with unit and payload variants and `::` constructors; `match` expressions with
  literal, binding, wildcard, bool and nested enum patterns, order-based arm selection;
  syntactic exhaustiveness checking for enums/bools and wildcard-required types;
  reference semantics for structs/enums (shared objects, allocated via `__alloc`);
  comparable diagnostics for constructors, fields, patterns and non-exhaustive matches;
  `examples/shapes.romeo`; 182 tests (146 previous + the new shapes golden in
  `test/romeo.test.js` + 35 in `test/structs.test.js`); 11 examples; this spec. Still no
  generics, methods, stdlib, dynamic lists, string indexing, or memory reclamation.
- **0.4** — byte-based strings: `s[i]` returns byte `0..255` with a bounds check,
  string ordering `< <= > >=` by unsigned UTF-8 byte order, string index assignment
  rejected, and pure builtins `contains`, `starts_with`, `ends_with`, `index_of`,
  `slice`; six host imports appended (`str_cmp`, `str_contains`, `str_starts_with`,
  `str_ends_with`, `str_index_of`, `str_slice`, ABI indices 8–13, with `str_cmp` also
  used for constant folding); `for x in array` with a single evaluation of the
  iterable, static length, fresh element copy per iteration, scoped mutable loop
  variable, and `break`/`continue`/`return`; `examples/text.romeo`; versioned searchable
  knowledge base `kb-2026-12-30.1` (18 sources, 22 decisions K-001…K-022) with
  `tools/kb.mjs`; 269 tests (148 in `test/romeo.test.js`, 35 in
  `test/structs.test.js`, 54 in `test/strings_iter.test.js`, 32 in
  `test/knowledge.test.js`); 12 examples; this spec. Still no generics, methods/traits,
  closures, dynamic lists, stdlib/modules, Unicode helpers, memory reclamation, typed
  IR/optimizer, native targets, concurrency, or translation frontends — see
  `knowledge/decisions.json` and `ROADMAP.md`.
- **0.5** — generic functions (`fn name<T, ...>`), monomorphised per inferred type
  argument combination, with recursive generics, effects checked per instance, a
  256-instance limit and the declaration/call diagnostics listed in §4.5;
  generic data types (§4.6): generic `struct` and `enum` declarations, monomorphised
  layouts (cached, recursive types allowed, 256-type limit), struct-literal and
  enum-constructor type inference from payloads and from expected types (`let`
  annotations, assignments, returns, fields, array elements, branches, generic call
  results), explicit enum type arguments `Option::<i32>::None`, generic enum patterns
  with exhaustiveness, and their diagnostics; `examples/generics.romeo` and
  `examples/option_result.romeo`; \"did you mean …?\" suggestions for unknown variables,
  functions, types and struct fields (edit distance 2); machine-readable CLI output via
  `romeo check|build|run|version --json` (structured `errors[{line,col,message}]`, `ok`,
  build size, captured run output and error kind); `npm test` now runs
  `node --test test/*.test.js` so it works on current Node versions; knowledge base
  `kb-2026-12-30.3` marks K-004 implemented; 305 tests (22 new in
  `test/generics.test.js`, 14 in `test/generic_types.test.js`); 14 examples; this spec.
  Added later in 0.5.0 (same version number): traits, impl blocks, generic bounds and
  static method dispatch (§4.7, K-023) — `trait`/`impl` keywords, `self` receivers,
  bounds `T: A + B`, compile-time resolution to direct calls, trait/impl signature and
  ambiguity diagnostics; `examples/traits.romeo`; `test/traits.test.js` (16 tests); 321
  tests; 15 examples; knowledge base `kb-2026-12-30.4` marks K-023 implemented.
  A later 0.5.0 change (K-025, no language change) refactored the checker into modules
  (`types`, `diag`, `const_eval`, `layout`, `traits`, `context`, `abi`, `pipeline`),
  added an explicit compiler context and structured diagnostic codes alongside the
  unchanged human messages; 355 tests; knowledge base `kb-2026-12-30.6`.
  Still no trait objects, generic traits/impls, modules, collections, memory reclamation, IR/optimizer,
  native targets, concurrency or translation frontends.
- **1.0.0** — version label; the implemented language surface remains the 0.5
  surface. The compiler now has conservative arithmetic folding enabled by
  default, optimized-versus-baseline differential tests, deterministic syntax
  fuzzing, and a size/runtime comparison tool. Project package imports, lockfile
  integrity, host services, and developer tools are documented in their own
  guides because they extend the host workflow rather than the core grammar.
