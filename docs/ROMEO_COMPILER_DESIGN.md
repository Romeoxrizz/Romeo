# Romeo Compiler Design — version 1.0.0

Status: describes the implemented compiler (`src/`,
zero dependencies, ES modules that run unchanged in Node, Bun and browsers). The
knowledge base tooling (`tools/kb.mjs` 414 lines, `knowledge/`) sits outside `src/` and
is never imported by the compiler. Architecture rationale and decisions are in
[`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md); this document is the working guide to
how the code is organised. After the 0.5.0 semantic refactor (K-025), the extracted
modules and their contracts are listed in [`ROMEO_COMPILER_STAGES.md`](ROMEO_COMPILER_STAGES.md).

## 1. Pipeline

```
source text
   │  lex()            src/lexer.js     → tokens {type, value, line, col}
   ▼
tokens
   │  parse()          src/parser.js    → { consts, fns, structs, enums }
   ▼
AST
   │  check(ast)       src/checker.js  → { functions, constants, errors }
   │     pass -1: type-name collection (struct/enum shells, forward/recursive refs)
   │     pass 0:  const evaluation (folds into literal nodes)
   │     pass 0.5: struct field / enum payload layout (after consts are known)
   │     pass 1:  function signature collection (params, return type, effects)
   │     pass 2:  body checking (types, effects, const substitution, annotations,
   │               struct/enum constructors, fields, match exhaustiveness,
   │               string index/order/helper checks, for-in array/void checks)
   ▼
annotated AST (every expression node has .type)
   │  emitWasm(ast)    src/wasm.js     → Uint8Array (one wasm module)
   ▼
bytes
   │  instantiate()/run()  src/runner.js  → host imports (env.*), runs entry
   ▼
output (CLI src/cli.js or playground/app.js)
```

`src/index.js` exports `compile(source)` which returns
`{ ok: true, wasm, errors: [] }` or `{ ok: false, wasm: null, errors: RomeoError[] }`.
It never throws for user input errors; lexer/parser errors are caught and returned as
one-element error lists, checker errors are returned as a list.

`src/errors.js` defines `RomeoError extends Error` with 1-based `line`/`col` and
`toString()` = `line:col: message`.

The knowledge base is not a compiler stage: `src/` never reads `knowledge/` or imports
`tools/kb.mjs`. Compiler releases record the KB version they were validated with; the
KB is updated and validated with `node tools/kb.mjs validate` as a release step.

## 2. Lexer (`src/lexer.js`)

- Hand-written character loop; no regexes. Tracks 1-based line and column for every
  token.
- Keywords are a `Set` (`fn let if else while for in return break continue needs const
  struct enum match as true false i32 f64 bool str`); identifiers are
  `[A-Za-z_][A-Za-z0-9_]*`.
- Operators: three-char `..=`, two-char `-> == != <= >= && || .. += -= *= /= %= :: =>`,
  and single chars `(){}:,=+-*/%!<>;[]` plus `.` (field access; a `.` followed by a
  digit still starts a float literal).
- Comments `//` run to end of line.
- Integer literals strip `_`, are parsed with `Number`, must be safe integers and
  `<= 2147483648` (the lexer lets `2147483648` through so the parser can form
  `-2147483648`; the parser/checker reject it anywhere else).
- A `.` starts a fraction only when a digit follows it (`1.5`; `1.foo` is not valid
  as a float literal).
- String literals support escapes `\n \t \r \\ \" \0`; unknown escapes and raw newlines
  are lexer errors.

## 3. Parser (`src/parser.js`)

Recursive descent, one method per precedence level plus postfix/primary. The grammar is
documented at the top of the file and in [`ROMEO_SPEC.md`](ROMEO_SPEC.md) §2.

AST node kinds (all carry `line`/`col`):

| Category | `kind` | Shape highlights |
| --- | --- | --- |
| program | `program` | `{ consts, fns, structs, enums }` |
| top-level | `const` | `{ name, type|null, init }` |
| | `fn` | `{ name, params:[{name,type,line,col}], ret|null, needs:[{name,line,col}], body }` |
| | `struct` | `{ name, fields:[{name, type, line, col}] }` (type syntax, not yet resolved) |
| | `enum` | `{ name, variants:[{name, payload:[type...], line, col}] }` |
| block | `block` | `{ stmts:[...], tail|null }` |
| statements | `let` | `{ name, type|null, init }` |
| | `assign` | `{ name, op, value }` (`op` ∈ `= += -= *= /= %=`) |
| | `indexAssign` | `{ target: indexExpr, value }` |
| | `fieldAssign` | `{ target: fieldExpr, value }` (also `l.end.x = v`; parser rejects compound field ops) |
| | `return` | `{ value|null }` |
| | `while` | `{ cond, body }` |
| | `for` | counted range: `{ varName, start, end, inclusive, body }` |
| | `forEach` | array element iteration: `{ varName, iterable, body }` (0.4) |
| | `break`, `continue` | `{}` |
| | `expr` | `{ expr }` (only calls, `if` and `match` may stand alone) |
| expressions | `int`, `float`, `str`, `bool` | `{ value }` |
| | `var` | `{ name }` |
| | `unary` | `{ op: '-'|'!', expr }` |
| | `binary` | `{ op, left, right }` |
| | `call` | `{ name, args }` |
| | `if` | `{ cond, then:block, else:block|if|null }` |
| | `arrayLit` | `{ items }` |
| | `arrayRepeat` | `{ value, count: number|{name,line,col} }` |
| | `index` | `{ target, index }` |
| | `field` | `{ target, name }` (postfix `.name`) |
| | `cast` | `{ expr, toType }` |
| | `structLit` | `{ structName, fields:[{name, value, line, col}] }` |
| | `enumCtor` | `{ enumName, variant, args:[expr] }` |
| | `match` | `{ scrutinee, arms:[{pattern, body}] }` (`body` is an expression or block) |
| patterns | `wildcard` | `{ }` (`_`) |
| | `bind` | `{ name }` |
| | `int`, `float`, `str`, `bool` | `{ value }` (negative numbers folded into the literal by the parser) |
| | `enum` | `{ enumName, variant, args:[pattern] }` (`E::V` / `E::V(p1, ...)`, nested allowed) |

Type syntax is represented raw for array lengths and named types:
`'i32' | 'f64' | 'bool' | 'str' | { kind:'name', name, line, col } | { kind:'array', elem, len: number|{name,line,col}, line, col }`.
The checker resolves it (`resolveType`, which looks up names in `typeDefs`).

Parsing details worth knowing:

- `parseBlock` decides between statement and tail by lookahead: after parsing a
  generic expression, if the next token is `}` it is the tail; if the expression is a
  call or `if` and not `}` it is an expression statement; otherwise a targeted error
  suggests assigning or returning the value. `a[i] = v` is detected after parsing the
  index expression (compound ops on elements are rejected with a hint).
- `for` parses the header expression (the start of a range, or the iterable of an
  element loop) with `parseExprNoStruct()`; since `..`/`..=` are not expression
  operators and `{` cannot be part of the header expression, parsing stops before the
  token that distinguishes the two forms. If that token is `{`, `parseFor` consumes the
  block and returns `{ kind: 'forEach', varName, iterable, body }`. If it is `..` or
  `..=`, it parses the end expression and block as before. Anything else throws
  `expected '..', '..=' or '{' after the for-in expression, found ...`. The loop
  variable must be a plain identifier in both forms; destructuring patterns are not
  supported. `forEach` is a statement only — it has no value.
- **Struct literal ambiguity:** `noStructLiteral` is a parser flag set while parsing
  `if`/`while` conditions, `for` header expressions (both range start/end and the
  `for-in` iterable), and the `match` scrutinee. With it,
  `primary` does not accept `IDENT '{'` as a struct literal (so `if go { ... }` and
  `if p.x == 2 { ... }` parse as headers). `parseExprAllowStruct()` clears it inside
  parentheses, call arguments, array literals, index expressions, struct literal
  field values, non-block match arm bodies, and `parseBlock()` resets it for every
  block. `if (P { x: 3 }).x == 3` therefore works.
- `parseStructDecl`/`parseEnumDecl` parse top-level declarations with optional trailing
  commas and produce targeted errors for missing separators/colons. Empty enums are
  allowed by the parser and rejected by the checker; empty structs are valid.
- `parseMatch` parses `match scrutinee { arm, ... }`, requires at least one arm, and
  parses each arm body as a block if it starts with `{`, otherwise as an
  expression-with-struct. `parsePattern` handles `_`, bindings, literals (negative
  int/float folded), `E::V(args)` recursively, rejects `INT_MIN` overflow, and rejects
  `Ident {` with `struct patterns are not supported yet; match on a field or use a
  wildcard`.
- `parseUnary` intercepts `-` followed immediately by the integer token `2147483648`
  and returns the literal `-2147483648`. A bare `2147483648` (or one that wasn't
  consumed by unary `-`) throws `outOfRange` at the parser boundary; inside postfix
  contexts (`2147483648 as f64`, `x[2147483648]`) the checker's `int` guard reports it.
- `parsePostfix` loops over `[index]` and `as type` left-to-right, so `x as f64 as i32`
  and `rows[i][j]` chain naturally. Casts bind tighter than unary minus.
- `parseArrayLiteral` accepts `[e; count]` (count = integer literal or identifier) or
  `[e, ...]` with an optional trailing comma; `[]` is rejected with a hint.
- Empty `needs { }` is rejected; omit `needs` instead. `const` inside a block is
  rejected with "const declarations are only allowed at the top level".

## 4. Checker (`src/checker.js`)

Runs as one function `check(program)` with passes -1, 0, 0.5, 1 and 2 and returns
`{ functions, errors, constants }`. It mutates the AST to attach types, layouts and
field/pattern annotations and to replace constant references.

### 4.1 Type representation

```
Type := 'i32' | 'f64' | 'bool' | 'str' | 'void' | 'error'
      | { kind: 'array', elem: Type, len: number }
      | { kind: 'struct', name, fields: [{name, type, offset}], fieldMap, size, def }
      | { kind: 'enum', name, variants: [{name, fields, offsets, tag}], variantMap, size, def }
```

Exports used by codegen: `isArray`, `isStruct`, `isEnum`, `typeName`, `sameType`,
`compatible` (arrays structural, structs/enums nominal by kind+name; `'error'` unifies
with anything to prevent error cascades), `slotSize` (8 for `f64`, else 4 — struct and
enum values are pointers), `PRINTABLE`, `PRINT_IMPORT`, `TO_STR_IMPORT`, `SCALARS`.
0.4 adds `OUT_OF_BOUNDS_IMPORT = 7`, `STR_IMPORT = { cmp: 8, contains: 9, startsWith: 10,
endsWith: 11, indexOf: 12, slice: 13 }`, `STRING_PAIR_BUILTINS` (helper name → result
type for the two-string helpers), and `compareBytes` (used by the const evaluator and
tests).

`resolveType(raw)` turns raw type syntax into `Type`, resolving array lengths against
the constant table, looking up `{kind:'name'}` in `typeDefs` (`unknown type 'X'`), and
rejecting unknown/non-i32/negative/oversized lengths. It is used for annotations, `as T`
casts, struct fields, enum payloads, and function signatures.

### 4.2 Pass 0 — constants

`evalConst(node, env)` computes `{ type, value }` or records an error and returns
`null`. It supports literals, earlier constants, unary/binary operators, `len(str)`,
and casts; it rejects calls, `to_str`, `if`, arrays, indexing, etc. Value semantics
match runtime: i32 ops wrap with `| 0`; i32 `/` truncates toward zero and rejects
zero and `INT_MIN / -1`; `%` rejects zero; f64 uses JavaScript numbers (IEEE-754);
comparisons/logic return booleans; `+` on strings concatenates; string ordering
(`< <= > >=`) on two `str` constants folds with `compareBytes` (unsigned UTF-8 bytes,
shorter proper prefix first), the same order as runtime `str_cmp`; casts use
`satF64ToI32` (NaN→0, clamp, trunc) or exact i32→f64 widening; scalar identity casts
return the same value. A `const` may reference only constants already in the map
(source order). Its declared type, if present, must equal the computed type exactly.

### 4.3 Pass 1 — signatures

For each function: reject builtin redefinition, constant-name clash, duplicate
function name, duplicate parameter names, unknown effect names (only `Stdio` known).
Record `{ params: Type[], ret: Type|'void', needs: Set }` in `functions`. All
signatures exist before any body is checked, so forward calls and recursion work.

### 4.4 Pass 2 — bodies

Context per function: `{ fn, functions, constants, scopes: Map[], ret, needs,
loopDepth, usedEffects: Map, errors }`. Scopes are a stack of name→Type maps;
`lookup` searches inner→outer, then the checker falls back to the constant table when
resolving a `var` expression. A resolved constant **rewrites the `var` node in place**
into a literal (`kind`/`value`) so codegen never sees constant references; constants of
non-scalar type (constants stay scalar in 0.4) would be rejected.

Checks:

- Statements: `let` (type exactness against annotation, no void), `assign`/compound
  (declared variable, operand rules, void rejection), `indexAssign` (target must be an
  array; a `str` target is rejected with `cannot assign to a string index: strings are
  immutable`; index i32, element type compatibility, no void), `return` (matches function
  return type / bare for void), `while`/`for` (bool cond; i32 bounds; new scope for the
  loop variable; body must be void; `loopDepth` bookkeeping), `forEach` (iterable type
  must be an array, loop variable gets the element type in a new scope, body must be
  void, `loopDepth` incremented), `break`/`continue` (require `loopDepth > 0`),
  expression statements (must be void).
- Expressions: `checkExpr` assigns `e.type` for every node; `checkBinary` centralises
  operator typing (no mixing i32/f64; `%` i32-only; `==`/`!=` on same scalar type,
  explicit error for arrays; ordering on two i32, two f64 or two str; `&&`/`||` bool).
  `index` accepts an array (element type, i32 index) or a `str` (i32 byte result, i32
  index; otherwise `string index must be i32, found X`); other targets report `cannot
  index a value of type X (only arrays and strings can be indexed)`.
- Builtins: `print` (printable scalar, records `Stdio` effect), `len` (str or array),
  `to_str` (printable scalar), and the pure 0.4 helpers `contains(s, sub) -> bool`,
  `starts_with(s, prefix) -> bool`, `ends_with(s, suffix) -> bool`,
  `index_of(s, sub) -> i32`, `slice(s, start, end) -> str`. Arity errors read
  `contains expects 2 arguments, found 1` / `slice expects 3 arguments, found 2`;
  argument errors read `argument K of 'name' must be T, found U`. Helpers never record
  an effect. `slice` is known to fail only at runtime (host range check), not at compile
  time, unless the arguments are non-`i32`.
- Calls: argument count/type checks; calls to user functions propagate each `needs`
  effect via `useEffect` (records the first offending use site for the error message).
- After the body: compare body type to the return type; any used effect not declared
  produces the "add needs { ... }" diagnostic at the first use site.
- Casts: allowed set = i32↔f64 and scalar identity; arrays and other pairs rejected.

Errors are pushed to `errors` with the nearest node's `line`/`col`; checking continues
where types are `'error'` to avoid cascades.

### 4.5 Types, layouts, structs and enums (0.3)

- **Pass -1** walks all `struct`/`enum` declarations (program order) and creates a
  shell in `typeDefs` keyed by name; duplicate names (including struct-vs-enum) report
  `duplicate type 'P'`. Names are also checked against functions/constants/builtins.
  Type expressions in fields, payloads or signatures that reference a shell succeed
  even before layout, which makes forward and mutually recursive types work. All value
  representations are `i32` pointers, so recursion needs no indirection syntax.
- **Pass 0.5** runs after constants so array field/payload lengths can use them. Struct:
  iterate fields in declaration order, reject duplicates, `resolveType` each field, set
  `offset = alignUp(end, slotSize(type))`, then `size = Math.max(8, alignUp(end, 8))`.
  Enum: reject an empty variant list, reject duplicate variant names, `resolveType`
  each payload type, lay payload slots from offset 8 the same way, tag = declaration
  index, `size = Math.max(8, alignUp(maxVariantEnd, 8))`. Any type whose size exceeds
  `2147483647` is an error. Offsets/tags stay on the type object.
- **`structLit`:** look up the name in `typeDefs`; unknown → `unknown type`; an enum →
  `'E' is an enum, not a struct; construct it with E::Variant(...)`. Each written field
  must exist (`struct 'P' has no field 'z'`), appear once (`duplicate field`), have the
  exact declared type (`field 'x' of 'P' must be i32, found f64`), and not be void.
  Every declared field must be present (`missing field 'y' in 'P' literal` /
  `missing fields 'y', 'z' ...`). Each field item's AST node is annotated with the
  resolved field object (`item.field = { name, type, offset }`) and the literal's
  `e.type` is the struct type. Field values are checked in **source order**.
- **`field`:** target must be a struct (`cannot access field 'foo' on a value of type
  i32 (only structs have fields)`); unknown field → `struct 'P' has no field 'z'`;
  annotates `e.field = fieldObject`; type is the field type. `fieldAssign` checks the
  target the same way, rejects void, requires the exact field type
  (`cannot assign bool to field 'x' of type i32`), and annotates the field object.
- **`enumCtor`:** unknown enum → `unknown enum 'Nope'`; a struct → `'P' is a struct,
  not an enum; construct it with P { ... }`; unknown variant → `enum 'E' has no
  variant 'B'`; arity mismatch → `variant 'A' of enum 'E' expects 2 values, found 1`;
  payload arg type mismatch → `argument 1 of E::A must be f64, found i32` (void args
  are rejected the same way). Annotates `e.variant` with the variant object (which
  carries payload types, offsets, tag) and `e.type` with the enum type. Arguments are
  checked in source order.
- **Operators/builtins:** `==`/`!=` reject structs and enums with dedicated
  "not implemented yet" messages; all other binary ops fall through to the normal
  scalar type errors; `print`/`to_str` accept only scalars (`found P` otherwise);
  casts reject structs/enums; constants reject struct/enum literals and constructors
  as non-constant expressions.

### 4.6 `match` checking (0.3)

- `checkMatch` rejects a void scrutinee; evaluates the scrutinee once conceptually (the
  emitter uses one temp local), then for each arm calls
  `checkPattern(pattern, scrutineeType, bindings)`.
- `checkPattern` returns a *pattern type* (or `'error'`) and records bindings in a
  per-arm map with duplicate detection (`duplicate binding 'v' in match pattern`):
  - `wildcard` → scrutinee type; `bind` → scrutinee type + adds `name`;
  - literals (int/float/str/bool) must equal the scrutinee type (`match pattern has
    type i32, but the value being matched has type bool`), else `'error'`;
  - enum pattern: enum must exist (`unknown enum 'Z' in match pattern`), variant must
    exist (`enum 'A' has no variant 'Z'`), arity must match (`variant 'X' of enum 'A'
    expects 1 value, found 2`), subpatterns checked recursively against payload types,
    and the pattern's enum type must equal the scrutinee type (`match pattern has type
    B, but the value being matched has type A`). Subpatterns record their own coverage
    info.
- Each arm opens a scope, defines bindings, checks the body expression/block, and pops.
  Arm types must agree; `void` arms are allowed only if all arms are void. The match's
  type is the common arm type (or void).
- **Exhaustiveness** is computed in the same walk and reported at the match node:
  a top-level wildcard/binding sets `covered.all`; otherwise a `bool` scrutinee needs
  `true` and `false` (missing list e.g. `missing: false`); an enum needs each variant to
  have an arm with matching tag, correct arity, and **all subpatterns irrefutable**
  (`wildcard`/`bind` only — nested enum patterns and literals are not irrefutable), and
  records missing variants by name (`missing: B, C`); any other type needs a wildcard or
  binding (`match on i32 is not exhaustive; add a wildcard arm '_ => ...'`).
  There is no reachability check: duplicate or shadowed arms are accepted, and the
  first match at runtime wins.

### 4.7 Strings and array iteration (0.4)

- **String index:** `s[i]`: `s` must be `str` (`checkExpr` target), `i` must be `i32`
  (`string index must be i32, found f64`); result type `i32`. The checker does not
  bounds-check (index may be dynamic); codegen emits the check. `s[i] = v` goes through
  `indexAssign`, which rejects any `str` target with `cannot assign to a string index:
  strings are immutable` before checking the value. Compound assignment to a string
  element (`s[0] += 1`) is rejected earlier by the parser like array elements.
- **String ordering:** `checkBinary` allows `< <= > >=` when both operand types are
  `str` (in addition to i32/i32 and f64/f64), result `bool`; mixed `str`/`i32` yields
  `operator '<' expects two i32, two f64 or two str operands, found str and i32`. The
  const evaluator mirrors this with `compareBytes`.
- **Helpers:** the five names are in `BUILTINS`, so they cannot be redefined and are not
  variables. `STRING_PAIR_BUILTINS` drives contains/starts_with/ends_with/index_of
  (two `str` args, result from the table); `slice` is checked separately for
  `(str, i32, i32)`. `print`/`to_str`/casts/`==` on helpers' results follow the ordinary
  rules.
- **`forEach`:** `checkStmt` evaluates `stmt.iterable` once for its type, requires
  `isArray(t)` (`for-in loop needs an array, found X`), pushes a scope with
  `stmt.varName -> t.elem`, checks the body with `checkBlock(stmt.body, { allowTail:
  false })` (or equivalent void requirement), and reports `a for-in body must not
  produce a value (found X)` if the body's type is not void. The loop variable is an
  ordinary binding, so assignment/shadowing rules need no special case; `loopDepth`
  makes `break`/`continue` legal and rejects them outside loops. There is no
  reachability or "loop variable never read" warning.
- **Failure cases tested:** non-array iterable (i32, str, struct, enum, f64, bool),
  void iterable, void body expression/tail, break/continue outside loops, loop variable
  out of scope after the loop, string index type/void target, index assignment to a
  string, mixed ordering types, wrong helper arity/types, helper name redefinition.

## 5. Code generator (`src/wasm.js`)

Writes the WebAssembly binary directly (no external tools). `emitWasm(program)` lays
out the module; `class Emitter` compiles one function body.

### 5.1 `Emitter`

State: `code: number[]`, `localTypes: wasmValtype[]`, `numParams`, `scopes` (stack of
name→local index; parameters occupy indices `0..numParams-1`), `depth` (number of
currently open block-like constructs), `loops` (stack of `{ breakLabel,
continueLabel }`).

- **Locals:** one wasm local per `let` (and per hidden temporary). No reuse between
  scopes; locals are grouped by type in the function header. `forEach` allocates three
  hidden locals (array pointer `i32`, counter `i32`, element of the element's wasm type)
  and reuses one element local for every iteration; the loop variable name is bound to
  that element local inside the loop scope.
- **Scopes:** `pushScope`/`popScope` around blocks; `for` pushes a scope binding the
  loop variable to its hidden counter local; `forEach` binds the variable name to its
  element local, so an inner `let x` or nested `for x` shadows it normally.
- **Structured control flow:** `openBlock(op, blockType)` records `label = depth`,
  emits the block opcode, and increments `depth`; `closeBlock()` emits `end` and
  decrements. `relDepth(label) = depth - 1 - label`; `emitBr`/`emitBrIf` use it.
  Note `else` (`0x05`) does **not** change depth — it continues the same `if` block.
- **Loops:** `while` opens `block $exit` then `loop $head`, tests `!cond` → `br_if
  $exit`, pushes `{ breakLabel: $exit, continueLabel: $head }`, emits body, drops a
  value if the body somehow has one (checker prevents it), branches to `$head`.
  `for` allocates hidden `i` and `end` locals, evaluates start then end once, opens
  `block $exit` / `loop $head`, tests `i < end` (or `i <= end`) else `br_if $exit`,
  opens a **continue block** `block $cont` around the body, pushes `{ breakLabel:
  $exit, continueLabel: $cont }`, closes the continue block, emits `i = i + 1`, then
  `br $head`. So `continue` jumps out of the body to the increment. `break`/`continue`
  emit `br` to the top loop context. `forEach` has the same shape: evaluate the
  iterable once into the pointer local, set counter 0, `block $exit { loop $head { i
  >=u N → br $exit; block $cont { elem = load(ptr + i*stride); bind x; body }; i += 1;
  br $head } }`; `break` targets `$exit`, `continue` targets `$cont`. There is no
  per-iteration bounds check because the loop guard already guarantees `i <u N`.
- **Expressions:** numbers/bools/strings become constants (`str` uses the pooled
  literal offset stored on the AST node); `var` → `local.get`; unary/binary map to
  wasm opcodes; `&&`/`||` compile to `if (result i32)` with the short-circuit arm;
  `str +`/`==`/`!=` call runtime helpers `__concat`/`__eq`; string ordering evaluates
  both operands, calls `str_cmp(a, b)`, then applies `BIN_I32[e.op]` to the result and
  0; `str` indexing uses `emitStringByte`; casts emit
  `f64.convert_i32_s` (`0xb7`) or `i32.trunc_sat_f64_s` (`0xfc 0x02`) or nothing for
  identity; `if` uses the wasm `if` blocktype (i32/f64/void).
- **Arrays:** `emitIndexAddress(e)` evaluates target then index, stores the index in a
  temp, emits the unsigned bounds check (`if idx >=u N { idx; N; call out_of_bounds;
  unreachable }`), then computes `ptr + idx * stride` via `i32.shl` by 2 or 3.
  `arrayLit` allocates `N * stride` bytes, stores each item with a constant offset;
  `arrayRepeat` allocates once, evaluates the value once into a temp local, and runs a
  fill loop when `N > 0`. Loads/stores use `i32.load`/`i32.store` (align 4) for 4-byte
  slots and `f64.load`/`f64.store` (align 8) for `f64`.
- **String indexing (`emitStringByte`):** evaluate the target into a pointer local and
  the index into an index local (once each, target first), load `[len]` from the header
  into a length local, emit `if (idx >=u len) { call out_of_bounds(idx, len);
  unreachable }`, then `i32.load8_u` at `ptr + 4 + idx`. This is the only string access
  emitted directly; helper builtins call their host imports after evaluating arguments
  left to right.
- **Structs/enums:** `structLit` emits `i32.const size; call __alloc`, saves the
  pointer in a temp local, then evaluates each field value in source order and stores
  it at `item.field.offset` with `i32.store`/`f64.store` (helpers `emitLoad(type,
  offset)` / `emitStore(type, offset)` use the wasm memarg offset immediate), leaving
  the pointer as the value. `field` evaluates the target pointer and emits a load at
  `e.field.offset`. `fieldAssign` evaluates the target pointer, evaluates the value,
  and stores at the field offset. `enumCtor` allocates `e.type.size`, stores the
  variant tag (`i32.const tag; i32.store offset 0`), then evaluates arguments left to
  right and stores each at `e.variant.offsets[i]`; unit variants still allocate and
  store tag 0. Struct/enum values are just those pointers.
- **`match`:** `emitMatch(e)` allocates a temp local for the scrutinee (evaluated once),
  opens a result block typed as the common arm wasm type (`f64`, `i32`, or void if the
  match is void), then for each arm opens a *next-arm* block that falls through to the
  following arm. Inside an arm, `emitPatternTest(pattern, emitValue, failLabel)` emits
  the failing test (`i32.eq` + `eqz`, `f64.eq` + `eqz`, `call __eq` + `eqz`, or for
  enums a tag load/compare plus recursive tests of payload fields loaded at their
  offsets); bindings allocate a fresh arm-scoped local, store the value into it, and
  bind the name. A failed test branches to the next-arm block; a matching arm emits
  its body in a pushed scope and `br`s to the match exit. After the last arm the block
  is closed and `unreachable` is emitted (the checker guarantees exhaustiveness).
  Nested enum patterns work because `emitPatternTest` recurses using the loaded field
  value.
- **Calls/builtins:** `print` → import index by argument type; `len` → constant for
  arrays or `i32.load` of the string length; `to_str` → import (or nothing for `str`);
  `contains`/`starts_with`/`ends_with`/`index_of` → two string args then the matching
  import via `mod.imports`; `slice` → three args then `strSlice`; user calls → `call
  fnIndex`.
- **End of function:** emits body, falls through to `unreachable` if the function
  returns a value but the body type is void (checker normally prevents this), then
  emits locals header + code as a function body.

### 5.2 Module assembly

- **String pool:** `walk(program)` recursively finds `kind:'str'` nodes (including
  string literal patterns), interns by value, assigns 4-byte-aligned offsets starting
  at 16, writes `[len][bytes]` into the data segment, and stores `node.offset` on each
  AST node. It skips annotation keys `ANNOTATION_KEYS = { type, offset, field, enumType,
  variant }` while walking: type objects can be recursive (`struct Node { next: Node }`)
  and attached layout objects are not AST nodes, so walking them would loop or corrupt
  the pool.
- **Heap start:** `(cursor + 15) & ~15`; initial pages as in the memory model doc.
- **Import table (indices 0–13, append-only):** `print_i32`, `print_f64`,
  `print_bool`, `print_str`, `i32_to_str`, `f64_to_str`, `bool_to_str`,
  `out_of_bounds`, then 0.4's `str_cmp`, `str_contains`, `str_starts_with`,
  `str_ends_with`, `str_index_of`, `str_slice` — all from module `env`, in that order in
  `IMPORT_SIGS`. `mod.imports = { outOfBounds: 7, strCmp: 8, contains: 9, startsWith:
  10, endsWith: 11, indexOf: 12, strSlice: 13 }` gives emitters named indices so
  appending never quietly rebinds an old name. The signatures in `IMPORT_SIGS` and the
  host functions in `src/runner.js` must stay in the same order.
- **Function indices:** imports 0–13, then user functions in declaration order (so the
  first user function is index 14), then runtime helpers `__alloc`, `__concat`, `__eq`.
  `fnIndex` maps names to indices; `mod = { fnIndex, runtime, imports }` is passed to
  each Emitter. Adding imports shifted every user/runtime index by 6; those indices
  are computed, never hard-coded except in the import constants.
- **Sections:** type (interned, deduplicated), import, function, memory, global
  (global 0 = heapStart, mutable i32), export (every user fn by name, `memory`,
  `__alloc`), code (user bodies + runtime helper bodies), data (if pool non-empty).
- **Encoding helpers:** `uleb`, `sleb` (signed LEB128), `vec`, `section(id, bytes)`,
  `strBytes` (UTF-8 length-prefixed name), `f64Bytes` (little-endian IEEE-754).
- **Runtime helpers** are hand-written byte arrays: `rtAlloc`, `rtConcat(allocIdx)`,
  `rtEq`. They are ordinary wasm functions appended after user functions.

## 6. Host runtime and tooling

- `src/runner.js` (115 lines): `instantiate(bytes, { print })` builds all 14 `env`
  imports with `TextEncoder`/`TextDecoder`, reads/writes `[len][bytes]` in the module's
  exported memory using `DataView`/`Uint8Array`, allocates host-built strings through
  `exports.__alloc`, and throws a plain `Error` from `out_of_bounds`. 0.4 adds raw-byte
  helpers (`bytesOf`, `writeBytes`, `findBytes`, `startsAt`, `cmpBytes`) and the six
  string imports: `str_cmp` → -1/0/1; `str_contains`, `str_starts_with`,
  `str_ends_with` → 1/0; `str_index_of` → byte offset or -1; `str_slice` → validates
  `start >= 0 && end >= start && end <= len` (throws `slice out of bounds: start S,
  end E, length L`) then copies with `hay.slice(start, end)` before allocating via
  `__alloc`, because growing memory detaches the old view. `run(bytes, { print, entry =
  'main' })` instantiates and calls the entry export (with a helpful error listing
  exports if missing). `formatErrors(errors)` renders `line:col: message` lines.
- `src/cli.js`: parses `run|build|check|version`, `--fn`, `-o`, `-h/--help`; reads the
  file, compiles, prints errors and exits 1, writes wasm for `build`, runs for `run`
  (mapping `WebAssembly.RuntimeError` to `runtime trap: ...` and other errors to their
  message, both exit 1). No other commands exist yet (see ROADMAP).
- `playground/`: `index.html`, `app.js`, `style.css`; `app.js` imports
  `../src/index.js` and `../src/runner.js` directly as ES modules, loads samples from
  `../examples/*.romeo`, runs them in the browser, displays compile/runtime errors,
  saves the last program in `localStorage`, and shows wasm size + compile time.
  `scripts/serve.js` is a static file server with correct MIME types.
- `test/romeo.test.js` (148 tests: the 0.1/0.2 suites, the `shapes` and `text`
  examples in the golden loop, integration), `test/structs.test.js` (35: structs, enums,
  match, `shapes` golden), `test/strings_iter.test.js` (54: byte strings, ordering,
  helpers, errors, invalid UTF-8, const folding, `for-in`), and `test/knowledge.test.js`
  (32: KB validation, mutation negatives, search, records, CLI) — 269 total. They use
  `compile`, `run`, and spawn `src/cli.js` for CLI tests; KB tests import
  `tools/kb.mjs` and spawn it. See [`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md) §6
  and [`ROMEO_SECURITY.md`](ROMEO_SECURITY.md) for the testing strategy.
- `knowledge/` + `tools/kb.mjs`: source/decision JSON, KB changelog/README, and the
  dependency-free `validate`/`search`/`list`/`show` CLI. The compiler and host never
  import them. `package.json` exposes `npm run kb`.

## 7. How to add a language feature

Use the 0.2, 0.3 and 0.4 additions as the template. For a feature such as a new
statement or expression:

1. **Lexer:** add keywords/operators to the sets in `src/lexer.js` (and update
   `README.md` keyword list + spec §1).
2. **Parser:** add AST node kind + parse method; update the grammar comment and
   `ROMEO_SPEC.md` §2; decide precedence (postfix vs unary) carefully and test it.
3. **Checker:** add type rules in `checkStmt`/`checkExpr`; use `compatible`/`sameType`
   for structural types; add `loopDepth`/scope bookkeeping if it affects control flow;
   add const-evaluator rules if it is allowed in `const` (default: no). If you attach
   a type/layout object to an AST node under a new key, add that key to
   `ANNOTATION_KEYS` in `src/wasm.js` so the string-pool walker does not descend into
   it (recursive types would otherwise loop).
4. **Codegen:** add an `emitStmt`/`emitExpr` case using `openBlock`/`closeBlock`,
   `relDepth`, `allocLocal`, and the existing `emitLoad`/`emitStore` helpers; never
   emit an unchecked memory access. If you add a host import, append it to
   `IMPORT_SIGS` in `src/wasm.js`, the `mod.imports` map and `src/runner.js` at the
   **end** (never reorder existing indices), and update the ABI table in
   `ROMEO_ARCHITECTURE.md` §3 + the manual-instantiation test. A new builtin name goes
   into `BUILTINS` in `src/checker.js`, the builtin dispatch in `src/wasm.js`, the
   spec/README builtin tables and the definition-error tests.
5. **Tests:** positive tests, negative (checker/parser) tests with exact messages,
   boundary cases, and CLI behaviour where relevant; keep old tests passing unless a
   deliberate behavior change is documented in `CHANGELOG.md`.
6. **Docs and knowledge base:** `ROMEO_SPEC.md`, `README.md`, `CHANGELOG.md`,
   `ROADMAP.md`, and the design/memory/security docs if guarantees or layout change.
   Update the relevant decision in `knowledge/decisions.json` (status, `implementedIn`,
   real evidence paths), bump the KB version in both JSON files and
   `knowledge/CHANGELOG.md`, and run `node tools/kb.mjs validate`. If a feature is not
   shipped, it stays `future`/`experimental`/`rejected` with no `implementedIn` or
   evidence.
7. **Verify:** `npm test`, `node tools/kb.mjs validate`, every example builds and runs
   (Node and Bun), and the playground is checked in a real browser (no exceptions in
   the console; screenshots refreshed if the UI changed).

## 8. Current limitations and design debt

- No typed IR: the checker annotates the AST and codegen walks it directly. The Wasm
  emitter conservatively folds literal arithmetic, comparisons, and boolean negation;
  division and remainder remain at runtime to preserve traps. Differential tests compare this
  pass with folding disabled, and `npm run bench:fold` reports Wasm size and timing for
  one synthetic workload. Dead-code and bounds-check elimination are not implemented.
- Strings are byte-only in 0.4: no Unicode/code-point/grapheme helpers, no string
  builders, no searching from an offset, and `for-in` does not iterate strings. `slice`
  allocates a new string and nothing is freed. `for-in` iterates arrays only — no
  lists, iterators/generators, or index variable.
- The six string host imports are declared by every module, including programs that
  never touch strings, adding 117 bytes of fixed boilerplate. Removing unused imports
  needs a reachability pass and would change the ABI indices, so it is intentionally
  deferred.
- `match` exhaustiveness is the simple syntactic rule in §4.6, not a pattern-matrix
  usefulness algorithm: no `|` alternatives or guards, no unreachable-arm diagnostics,
  and nested enum patterns are treated as refutable so a fallback arm is required.
  Structs/enums have no value copy or equality/printing, and every object lives until
  the program exits (bump allocator).
- No source maps: wasm traps point at module offsets, not Romeo lines. CLI messages
  are human-readable for traps triggered through known opcodes, but line-level
  mapping needs a custom sections/producers mapping feature.
- `check()` mutates the AST (types, const substitution, string-pool offsets added
  later in `emitWasm`). Compile a program once; do not reuse an AST for a second
  codegen.
- Locals are never reused across sibling scopes; fine for small functions, one more
  thing an IR pass can improve.
- The CLI `check --incremental` caches successful checks by source hash; direct
  `compile()` calls still run every stage.
- The checker does not do control-flow analysis, so e.g. `if cond { return 1 }` without
  an `else` has type `void` and cannot be the tail of a value-returning function.
- `main` arity is not enforced by the checker (the host calls it with no arguments).
- Error recovery is per-expression/per-statement only; unknown-name and field
  diagnostics include bounded "did you mean" suggestions.
- The Wasm encoder and runtime helpers are tested indirectly through the compile/run
  tests and `WebAssembly.validate`; `test/fuzz.test.js` runs deterministic source
  mutations and `npm run fuzz` allows larger seeded runs. This is not coverage-guided
  fuzzing and does not replace a reference interpreter.
