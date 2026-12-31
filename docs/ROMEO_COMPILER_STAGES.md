# Romeo compiler stages and module contracts (1.0.0)

This document is the working map of the extracted semantic pipeline. It matches
`src/` after the 0.5.0 refactor (K-025), with current compiler additions documented
below. It replaces no language behavior: syntax,
types, generics, traits, effects and Wasm output are unchanged.

## 1. Stage list and ownership

| Stage | Owner module | Input | Output | Invariants |
| --- | --- | --- | --- | --- |
| Lexing | `src/lexer.js` | source text | token array | Every token has 1-based line/col; bad characters fail with `RomeoError` |
| Parsing | `src/parser.js` | tokens | raw AST | No name/type resolution; nodes carry positions; first error stops the parse |
| Type model | `src/types.js` | none (pure) | type predicates, names, equality, slots, suggestions | Nominal equality by name; no mutation of types |
| Diagnostics | `src/diag.js` + `src/errors.js` | message, optional position/options | `RomeoError` with code/severity/context/suggestion | Every error has a code from `DIAGNOSTIC_CODES`; message text unchanged |
| Constants | `src/const_eval.js` | raw const expression + env | `{ type, value }` or `null` + error | No AST mutation; arithmetic matches runtime (i32 wrap, IEEE f64, byte compare, saturating cast) |
| Layout | `src/layout.js` | type shell, bindings, env | filled fields/variants/size | Align to 4/8 bytes; at least 8 bytes; max 2 GiB; duplicates reported |
| Traits | `src/traits.js` | impl indexes | candidates, names, mangled names | Pure lookup; no diagnostics; static dispatch only |
| ABI | `src/abi.js` | none | print/string import indices, PRINTABLE | Import indices are append-only |
| Context | `src/context.js` | target options | compiler context | One owner per map/set; no module-level mutable state |
| Checking | `src/checker.js` | raw AST + optional context | annotated AST, signatures, instances, diagnostics | On success every name/type/effect/trait is resolved; on failure caller must not emit |
| Emit | `src/wasm.js` | concrete annotated AST + instances | Wasm bytes | Valid Wasm; deterministic; no hidden imports |
| Pipeline | `src/pipeline.js` | source text | `{ ok, wasm, errors }` (+ report) | Stops at first failing stage; emit guard rejects unresolved types; validates Wasm when available |
| Host | `src/runner.js`, `src/cli.js` | Wasm bytes, args | stdout/JSON | JSON errors keep `line`/`col`/`message` and add `code`/`severity`/`context`/`suggestion` |

The optional [reference interpreter](ROMEO_INTERPRETER.md) reuses parsing and
type checking, then evaluates the checked AST in `src/interpreter.js`. It is not
part of `STAGES` because it is an alternate execution path and emits no Wasm.

## 2. Dependency graph (no cycles)

```
src/constants.js ──► src/context.js ──► src/checker.js ──► src/pipeline.js ──► src/index.js
src/types.js ──────► src/diag.js ──► src/errors.js ──► lexer / parser / checker
src/types.js ──► src/const_eval.js ──► src/checker.js
src/types.js ──► src/layout.js ──► src/checker.js
src/types.js ──► src/traits.js ──► src/checker.js
src/abi.js ──► src/checker.js, src/wasm.js
src/checker.js ──► src/wasm.js uses only annotations on the AST (via types/abi)
src/errors.js is imported by lexer, parser, checker, pipeline; it imports only diag
```

Rules:

- `src/diag.js` and `src/types.js` import nothing from the compiler (leaf modules).
- `src/context.js` imports only constants; it never imports the checker.
- `src/index.js` is a façade: it re-exports the public API and holds `VERSION`.
- `src/wasm.js` no longer imports the checker; it imports `slotSize` from `types.js`
  and ABI indices from `abi.js`.

## 3. Compiler context (`src/context.js`)

`createCompilerContext(options)` returns:

```
{
  target: { name: 'wasm32', maxGenericInstances: 256, maxTypeInstances: 256 },
  diagnostics: [],                 // RomeoError list, filled via addError()
  typeEnv:     { types, genericTypes, typeCache, constants },
  symbolEnv:   { functions, genericTemplates, instances },
  traitEnv:    { traits, impls, implsByType },
  effectEnv:   { known: KNOWN_EFFECTS },
  state:       { instanceCount, typeInstanceCount, implFunctions },
  addError(error)
}
```

`check(program, { context })` uses the supplied context (or creates one). The result
carries `context` so tools and tests can inspect the environments without hidden
globals. Two contexts share nothing.

## 4. Structured diagnostics

Every `RomeoError` now has:

- `code`: stable identifier from `DIAGNOSTIC_CODES` (assigned in the constructor).
- `severity`: `'error'` for all compile diagnostics today.
- `message`: unchanged human text.
- `line`, `col`: 1-based source location (0 when no position).
- `context`: `{ stage, ...extra }` where `stage` is the classifier's category
  (`syntax`, `names`, `types`, `traits`, `generics`, `effects`, `patterns`, `constants`,
  `limits`, `compiler`) and extra fields can be attached by callers.
- `suggestion`: the name from `did you mean 'x'?`, or `null`.

Code table (`src/diag.js`):

| Code | Meaning |
| --- | --- |
| E0001 | uncategorized compiler error |
| E1001 | lexical or syntax error |
| E1002 | unsupported feature or compiler limit |
| E2001 | unknown name |
| E2002 | duplicate declaration or definition |
| E2003 | declaration conflict or reserved builtin (reserved; classification currently folds most into E2002) |
| E3001 | type mismatch or invalid operation |
| E3002 | trait or impl error |
| E3003 | generic type or inference error |
| E4001 | effect error |
| E5001 | pattern or match error |
| E6001 | constant, array or layout error |

Compatibility rules:

- Human output is `line:col: message` via `toString()` and `formatErrors` (unchanged).
- `romeo ... --json` errors keep `line`, `col`, `message` and add `code`,
  `severity`, `context`, `suggestion`. Consumers that read old fields keep working.
- Codes are assigned by ordered message rules; an explicit per-call code can be added
  later without changing messages.

## 5. Pipeline and guards

- `parseStage(source)` catches only `RomeoError` and returns `{ ast, errors }`.
- `checkStage(ast, options)` returns checker results plus the context.
- `emitStage(ast, instances)` emits only concrete functions (no generic templates),
  rejects any remaining unresolved parameter type with an internal diagnostic, and runs
  `WebAssembly.validate` when the runtime provides it. The emitter folds literal
  literal arithmetic, comparisons, and boolean negation by default. Division and
  remainder stay at runtime to preserve traps. The pass can be disabled for
  differential tests.
- `compile(source, options)` returns `{ ok, wasm, errors }`.
- `compileWithReport(source, options)` adds a stage report for tools and tests.

## 6. Regression protection

- `test/fixtures/regression.json` records valid programs with golden output and invalid
  programs with exact message substring, code, line and column. `test/regression.test.js`
  runs them and checks Wasm validation.
- `test/compiler_stages.test.js` tests each extracted module directly plus cross-stage
  integration (generics, generic structs/enums, traits, effects, recursive types,
  error locations and codes).
- Baseline before the refactor: 321 tests. After: 355 tests (321 previous + 34 new).
- Re-record the baseline only when a behavior change is intentional and documented.

## 7. Remaining coupling (honest list)

Still inside `src/checker.js` (about 1,500 lines after the split):

- name resolution and scope handling (`lookup`, `bind`, `scopeNames`);
- type resolution and generic unification/inference (`resolveTypeWith`, `unifyRaw`,
  `instantiateType`, `instantiateGeneric`);
- trait declaration/impl collection and method checking (`checkMethodCall`);
- expression, statement, block and pattern checking (`checkExpr`, `checkStmt`,
  `checkPattern`, `checkBinary`, `checkMatch`, `checkCall`);
- effect collection/use checking and pass ordering.

These are cohesive today, but splitting them needs a stable checked AST/IR boundary
and will be done with the typed IR milestone, not by moving code only. The Wasm
emitter still consumes the annotated AST directly; there is no CFG or MIR. Its
arithmetic folder is tested against the disabled baseline and measured with
`npm run bench:fold`.

## 8. How to add a stage or change one

1. Write or update the contract in this document and in the spec if behavior changes.
2. Add the module under `src/` with no imports from higher layers.
3. Wire it through the context or as an explicit argument; never add module-level
   mutable state.
4. Add unit tests for the module and at least one cross-stage test.
5. Keep diagnostic messages unchanged unless the change is intentional; update
   `test/fixtures/regression.json` only with a documented behavior change.
6. Update architecture, checklist, changelog and KB; run `npm test` and
   `node tools/kb.mjs validate`.
