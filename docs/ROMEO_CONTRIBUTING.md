# Contributing to Romeo

Romeo is a dependency-free JavaScript compiler for a small WebAssembly language. It is
aimed at beginners and intermediate programmers: readable code and honest docs matter
as much as features. This guide covers the workflow, the quality gates every change
must pass, and where things live.

## 1. Setup

Requirements: Node 18+ (tested on Node 26.15) and optionally Bun (tested 1.4.4).
There are **no dependencies** and no build step.

```sh
cd romeo

npm test                         # node --test test/  (269 tests)
npm run kb -- validate           # knowledge-base schema/reference checks
npm run kb -- search string bytes
node src/cli.js run examples/hello.romeo
node src/cli.js check examples/primes.romeo
node src/cli.js build examples/fib.romeo -o /tmp/fib.wasm
./bin/romeo version
./tools/verify-local.sh             # Bash: match the GitHub Actions checks
powershell -File tools/verify-local.ps1 # PowerShell: same checks on Windows

node scripts/serve.js 8800       # playground at http://127.0.0.1:8800/playground/
```

The Bash and PowerShell verification tools run the compiler/runtime suite, Python
bridge checks and the numeric, folding and game-loop benchmark smoke checks. They
need Node.js/npm and Python 3; `PYTHON` selects a non-default Python executable.
The scripts keep Romeo's compiler in its existing language and provide native
contributor workflows for Unix-like shells and Windows PowerShell.

Do not add npm dependencies to the compiler, runner, CLI, or playground. The whole
point is that copying the `romeo/` folder is enough to run everything in Node, Bun or
a browser.

## 2. Repository map

| Path | What it is |
| --- | --- |
| `src/lexer.js` | text → tokens with 1-based line/col |
| `src/parser.js` | tokens → AST (`{consts, fns, structs, enums}`) |
| `src/checker.js` | type collection/layout, const eval (incl. bytewise string ordering), type + effect check, match exhaustiveness, string/`for-in` checks, annotations |
| `src/wasm.js` | AST → wasm bytes, string indexing/ordering/helpers, `for-in`, runtime helpers (`__alloc`, `__concat`, `__eq`) |
| `src/runner.js` | 14 host imports (`env.*`: print/convert/bounds + string compare/search/slice), instantiate + run, error formatting |
| `src/index.js` | `compile(source)` and `VERSION` |
| `src/cli.js` | `run`, `build`, `check`, `version` |
| `src/errors.js` | `RomeoError` |
| `examples/` | 12 runnable programs; every one has a golden output in tests |
| `test/romeo.test.js` | 0.1/0.2 test suites + shared example/CLI checks (148 tests) |
| `test/structs.test.js` | 0.3 tests: structs, enums, match, shapes golden (35 tests) |
| `test/strings_iter.test.js` | 0.4 tests: byte strings, ordering, helpers, errors, invalid UTF-8, const folding, `for-in` (54 tests) |
| `test/knowledge.test.js` | KB validation, mutation negatives, search, records, CLI (32 tests) |
| `knowledge/` | searchable versioned knowledge base: `sources.json`, `decisions.json`, `CHANGELOG.md`, `README.md` (`kb-2026-12-30.1`) |
| `tools/kb.mjs` | dependency-free KB `validate`/`search`/`list`/`show` CLI and library; never imported by `src/` |
| `playground/` | browser playground (ES modules, no bundler) |
| `scripts/serve.js` | static server for the playground |
| `docs/` | spec, research, architecture, compiler design, memory model, security, benchmarks, contributing, screenshots |
| `README.md`, `ROADMAP.md`, `CHANGELOG.md` | user guide, phase plan, history |

Design references: [`ROMEO_SPEC.md`](ROMEO_SPEC.md) (what the language is),
[`ROMEO_ARCHITECTURE.md`](ROMEO_ARCHITECTURE.md) (why it is built this way, ADRs),
[`ROMEO_COMPILER_DESIGN.md`](ROMEO_COMPILER_DESIGN.md) (how the code works, feature
recipe), [`ROMEO_MEMORY_MODEL.md`](ROMEO_MEMORY_MODEL.md),
[`ROMEO_SECURITY.md`](ROMEO_SECURITY.md) (guarantees and non-guarantees),
[`ROMEO_BENCHMARKS.md`](ROMEO_BENCHMARKS.md) (what has been measured).

## 3. Quality gates (every change)

A change is done only when all of these hold:

1. **Implementation** in `src/` (and `playground/` if user-visible) with no new
   dependencies and browser parity preserved (same ES modules, no Node-only imports in
   files the playground loads).
2. **Tests** in `test/` (`test/romeo.test.js` for existing behaviour, or a new
   `test/<feature>.test.js` like `test/structs.test.js` for a new area): positive
   cases, negative cases asserting the exact diagnostic text, boundary cases, and
   differential tests where applicable (e.g. a constant expression is also evaluated
   at runtime and both results must match). Existing tests must keep passing; if an
   asserted behavior intentionally changes, update the test and record it in
   `CHANGELOG.md`.
3. **Docs** updated in the same change: `docs/ROMEO_SPEC.md` for language surface,
   `README.md` for users, `CHANGELOG.md` under the next version, `ROADMAP.md` status
   when a phase item lands, and the design/memory/security docs if layout, ABI, or
   guarantees change. Research-backed decisions also update the knowledge base (see
   §4.1).
4. **Measurement**: report actual facts (test count, module sizes, timings with
   environment). Never write a performance or "faster than X" claim without a
   reproducible benchmark section in `docs/ROMEO_BENCHMARKS.md`.
5. **Honesty about limits**: anything not implemented stays listed as not implemented
   in README "Limits", the spec §8.1, and `ROADMAP.md`. No placeholder commands or
   fake features.

## 4. How to add a language feature

See [`ROMEO_COMPILER_DESIGN.md`](ROMEO_COMPILER_DESIGN.md) §7 for the detailed
checklist. In short:

1. **Lexer** (`src/lexer.js`) — keywords/operators.
2. **Parser** (`src/parser.js`) — AST node + grammar comment; decide precedence.
3. **Checker** (`src/checker.js`) — type rules, scope/loop bookkeeping, const rules
   (default: not allowed in `const`), exact error messages with `line`/`col`.
4. **Codegen** (`src/wasm.js`) — `emitStmt`/`emitExpr` case using `openBlock`,
   `closeBlock`, `relDepth`, `allocLocal`, `emitLoad`, `emitStore`; any new host
   import goes into `IMPORT_SIGS` **and** `src/runner.js`, plus the ABI table and the
   manual-instantiation test in `test/romeo.test.js`. If the checker attaches new
   type/layout annotation keys to AST nodes, add those keys to `ANNOTATION_KEYS` in
   `src/wasm.js` so the string-pool walker skips them (type objects can be recursive).
5. **Tests** — as in §3, and run `npm test`.
6. **Examples/playground** — add or extend an example if it helps users see the
   feature; update `SAMPLES` in `playground/app.js` and the example count/golden
   outputs in the tests if you add a file.
7. **Docs** — as in §3.
8. **Verify** — `npm test`; `node tools/kb.mjs validate`; run every example (`for f in
   examples/*.romeo; do node src/cli.js run "$f" >/dev/null || echo "FAIL $f"; done`);
   build every example and check `WebAssembly.validate` (the test suite does this);
   open the playground in a browser or headless Chromium and confirm no console errors.

### 4.1 Knowledge-base workflow

The KB in `knowledge/` is the maintained, searchable record of language research and
decisions; it is versioned independently of the compiler (`kb-YYYY-MM-DD.N`) and the
compiler never imports it.

- Add a source to `knowledge/sources.json` with its URL, repository/branch, license and
  license evidence, verification metadata, and topic findings (the 12 required topics
  are enforced). Re-verify metadata against primary sources on the date you record.
- Record a decision in `knowledge/decisions.json` with a stable ID (`K-###`), status
  `implemented` | `future` | `experimental` | `rejected`, rationale, `romeoDesign` and
  alternatives. Only `implemented` decisions may have `implementedIn` and `evidence`,
  and every evidence path must exist relative to the repository root.
- When a feature ships, change the decision to `implemented`, set `implementedIn` to
  the compiler version, add real evidence paths (source, tests, docs), add a `future`
  entry for the next slice, bump the KB version in both JSON files, and add an entry
  to `knowledge/CHANGELOG.md`.
- Do not copy research claims into compiler code or delete rejected ideas; update the
  decision record instead so the reasoning stays searchable.
- Validate with `node tools/kb.mjs validate` (`npm run kb -- validate`); browse with
  `list`, `show K-001`, `search <term>` (all support `--json`).

### Adding a builtin or runtime import

- Builtins live in `checkCall` (`src/checker.js`) and in the `call` case of
  `Emitter.emitExpr` (`src/wasm.js`).
- Host imports are a fixed ABI: the index order in `IMPORT_SIGS` must match the
  object keys in `src/runner.js`, and both `ROMEO_ARCHITECTURE.md` §3 and the test
  that instantiates the module manually must list the same imports. Never reorder
  existing imports; append new ones so previously built modules/tools do not silently
  break within a version.

### Adding a `const`-allowed operation

Implement it in `evalConst`/`evalConstBinary` (and the cast branch) **and** make sure
the runtime checker/codegen agree on semantics (wrap, division by zero, saturation).
Add a differential test: evaluate the same expression as a `const` and at runtime and
assert both print the same value. Operations whose result is host-formatted (like
`to_str`) must stay disallowed in constants.

## 5. Code style

- Plain ES modules, 2-space indent, single quotes, no semicolons at line ends in
  existing files (follow the surrounding file).
- Keep functions small and name things after what they mean (`resolveType`,
  `emitIndexAddress`, `loopDepth`). Comments explain invariants and non-obvious
  decisions ("unsigned compare catches negative indexes too"), not line-by-line
  narration.
- Errors: user-facing diagnostics are `RomeoError(message, line, col)` created with
  the offending node's position; messages are lower-case sentence fragments (see the
  examples in `ROMEO_SPEC.md` §9) and tests assert them exactly. Internal compiler
  bugs throw plain `Error('internal: ...')`.
- The checker must stay total: when a sub-expression has type `'error'`, avoid
  cascading errors and let codegen be skipped (compile fails if any error exists).
- Codegen must never emit an unchecked memory access. New memory-touching features
  need a paragraph in `ROMEO_MEMORY_MODEL.md` and a bounds/failure test.
- No `eval`, no dynamic code generation, no Node built-ins in modules the playground
  imports (`index.js`, `lexer.js`, `parser.js`, `checker.js`, `wasm.js`, `errors.js`,
  `runner.js`).

## 6. Playground checks

The playground has no unit test runner; verify it in a real browser. With
`node scripts/serve.js 8800` running:

- Open `http://127.0.0.1:8800/playground/`, pick each of the 12 samples (including
  `text`) and press Run; confirm output matches the golden output in
  `test/romeo.test.js` / `test/structs.test.js`.
- Check error states: a missing effect, a syntax error, a divide-by-zero trap, an
  array index out of bounds, a string index out of bounds, an invalid `slice` range,
  a non-array `for-in` and a string index assignment (output before the failure must
  remain visible).
- Confirm the browser console has no errors or unhandled rejections.
- If you changed UI/layout, refresh `docs/playground-desktop.png` and
  `docs/playground-mobile.png` (README references them) and check a phone-width
  viewport (no horizontal scrolling; `scrollWidth === innerWidth`).

There is no CI configuration in the repository yet; when it is added (roadmap Phase
4) it should run `npm test` on Node and Bun, `node tools/kb.mjs validate`,
validate/build/run every example, run `romeo check` on the examples, and ideally run
the playground check headlessly.

## 7. Commits and pull requests (informal)

- Keep changes focused: one feature or fix per change, with its tests and docs.
- Write the why in the message/description and note which quality gates were run;
  include commands and results for anything not covered by `npm test`.
- Do not commit generated `.wasm` files or the playground's `localStorage` data.
- Do not weaken or delete a test to make a change pass. If a test encodes an old
  decision that the change deliberately reverses, update it and explain in
  `CHANGELOG.md`.
- Match the tone of the docs: direct, concrete, no marketing, no invented numbers.

## 8. Where to start

Good first contributions are small and well-bounded; check `ROADMAP.md` for phase
items and pick a slice:

- Add a new example (`examples/*.romeo`) that shows one feature clearly, with a golden
  output test and playground sample entry.
- Improve a diagnostic message and its tests (but keep messages stable unless the
  change is listed in `CHANGELOG.md`).
- Add edge-case tests for existing behavior (const folding, casts, bounds checks,
  parser precedence) that pin down behavior without changing the compiler.
- Docs corrections where this spec/README/roadmap disagree with the code — the code
  and tests are the source of truth; fix the doc and note any behavior gap in
  `ROADMAP.md`.
- Larger features (generics, stdlib, dynamic lists, memory reclamation, tooling) should
  start from the roadmap phase and update the design docs first.

## 9. License

By contributing you agree that your contributions are licensed under the MIT License
(see [`../LICENSE`](../LICENSE)).
