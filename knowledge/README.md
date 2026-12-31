# Romeo knowledge base

This directory is Romeo's **searchable, versioned research knowledge base**: where the
project records what it learned from established languages and compilers, which ideas it
adopted (and in which release), and which ideas it deliberately rejected or deferred.
It shipped with Romeo **0.4.0** and is described by decision **K-003** in
[`decisions.json`](decisions.json). Version `kb-2026-12-30.6` records **K-004**
(generics, functions and data types) and **K-023** (traits, impl blocks, bounds and
static method dispatch) and **K-025** (semantic compiler refactor) as `implemented` in
Romeo **0.5.0**, and **K-024** (target multi-stage compiler architecture) as `future`
with the audit and design documents.

The older narrative survey in
[`docs/ROMEO_LANGUAGE_RESEARCH.md`](../docs/ROMEO_LANGUAGE_RESEARCH.md) is kept as the
Phase 0 historical document; this directory is the maintained, validated source of truth.

## Files

| File | Purpose |
| --- | --- |
| `sources.json` | Source records: official URLs, repositories, branches, licenses with evidence, verification metadata, focus topics, findings per topic, Romeo takeaways and caveats. Schema `romeo-kb-sources@1`. |
| `decisions.json` | Feature and process decisions `K-001`…`K-025`: status (`implemented`, `future`, `experimental`, `rejected`), origin, purpose, benefits, limitations, license consideration, Romeo design, performance, safety, cost, compatibility, evidence paths. Schema `romeo-kb-decisions@1`. |
| `CHANGELOG.md` | Version history (`kb-YYYY-MM-DD.N`) with what changed and what was verified on which date. |
| `../tools/kb.mjs` | Dependency-free CLI and library: validate, search, list, show. |
| `../test/knowledge.test.js` | Tests for schema, references, evidence paths, search ranking and CLI exit codes. |

## Using the tool

```sh
node tools/kb.mjs validate
node tools/kb.mjs search string bytes
node tools/kb.mjs search generics
node tools/kb.mjs list decisions
node tools/kb.mjs show K-001
node tools/kb.mjs show rust-reference
node tools/kb.mjs search closure --json
```

`npm run kb -- search for-in array` works too. Add `--json` to any command for
machine-readable output. Exit code is `0` on success and `1` for validation errors,
unknown IDs or usage errors.

- **validate** checks JSON schemas, unique IDs, ISO dates, `https://` URLs, non-empty
  licenses and license evidence, source references from decisions, that all 12 topics are
  covered by findings, that every evidence path exists in the repository, that
  implemented decisions name both a compiler version and evidence, that `K-001`–`K-003`
  are implemented, and that `CHANGELOG.md` mentions the current KB version. (`K-004` is
  also implemented, in 0.5.0; the validator only requires the original 0.4 trio.)
- **search** splits the query into lower-case words and ranks sources and decisions by
  weighted substring matches (IDs and titles weigh most, then purpose/summary/design,
  then lists and supporting fields). Records matching every query word get a boost and
  prefer a single field for the snippet. This is deliberate simple retrieval: an AI agent
  can ask several small queries instead of loading every document into one prompt.
- **show** prints one full record; **list** prints the index.

## Versioning

KB versions use `kb-YYYY-MM-DD.N`. The version lives in both JSON files, must match
between them, and must appear in `CHANGELOG.md`. Any change to sources, findings,
decisions or their statuses bumps the KB version and appends a changelog entry; compiler
releases record which KB version they were validated with. The runtime compiler
(`src/`) never reads or imports the knowledge base or `tools/`.

## What was verified (and what was not)

During the 2026-12-30 research pass:

- All 12 documentation URLs in the task list returned **HTTP 200**.
- Repository license and default-branch metadata came from the **GitHub REST API**; where
  the API reported `NOASSERTION` or a per-directory license, the raw `LICENSE` file was
  fetched and recorded (CPython → PSF-2.0; LLVM/MLIR/Clang → Apache-2.0 WITH
  LLVM-exception; WebAssembly spec → W3C license for `document/` + `specification/`,
  Apache-2.0 for `spectec/` + `interpreter/`; Swift → Apache-2.0 with Runtime Library
  Exception).
- `mlir-org/mlir` does not exist; MLIR is recorded as part of `llvm/llvm-project`.
  `ziglang/zig` says "Moved to Codeberg"; its GitHub metadata still resolves.
- Blood's README was read from a local checkout; its benchmark claim is recorded as an
  unverified project claim, and its pre-alpha / ownership-checker-gaps / unaudited-crypto
  warnings are recorded as caveats.

Not verified: not every sentence of every documentation page was re-read on the retrieval
date. Findings are engineering summaries with a stated verification scope; re-verify a
specific claim before relying on it for a new decision. Each source record has a
`verified.date` so staleness is visible.

## Adding a source or decision

1. Add the source record to `sources.json` with a unique kebab-case `id`, `https://` URL,
   `license` and `licenseEvidence`, `verified` metadata, at least one `focus` topic from
   the top-level `topics` list, at least one `finding` whose `topic` is one of the 12
   topics, `romeoTakeaways` and `caveats`. Use `null` for absent `repo`/`branch`.
2. Add or update a decision in `decisions.json`: `K-NNN` id, `status`, `area` from the
   top-level `areas` list, existing `sources` ids, and the required fields. An
   `implemented` decision must set `implementedIn` to the compiler version and list real
   files in `evidence`.
3. When a feature ships, first update the spec/implementation/tests, then flip the
   decision to `implemented`, add `implementedIn` and evidence paths, and note the version
   in `CHANGELOG.md`.
4. Bump `kbVersion` in both JSON files, add a dated entry to `CHANGELOG.md`, and run
   `node tools/kb.mjs validate` and `npm test`.

## Decision process (from the research brief)

Research → integrate → specify → implement → test → benchmark → document, with honesty:

- Study each language's grammar, types, compiler, runtime, memory, concurrency, stdlib,
  performance, security, ecosystem, tooling and interop; record findings by topic.
- For each candidate feature record origin/purpose, benefits, limitations, licensing and
  implementation requirements, then design a Romeo-native equivalent and evaluate its
  performance and safety before adding it to the spec.
- Classify each candidate as **implemented**, **future**, **experimental** or
  **rejected**; never copy a feature blindly.
- Never claim a feature, target or translation works until tests and measurements exist.
  Unsupported features are recorded as limitations here and in the docs.

## Current decisions at a glance (kb-2026-12-30.6)

| ID | Decision | Status |
| --- | --- | --- |
| K-001 | Byte-based strings: `s[i]`, ordering, helper builtins | implemented (0.4.0) |
| K-002 | `for x in array` element iteration | implemented (0.4.0) |
| K-003 | Versioned, searchable knowledge base | implemented (0.4.0) |
| K-004 | Generics, monomorphised (functions and data types in 0.5.0) | implemented (0.5.0) |
| K-023 | Traits, impl blocks, bounds, static method dispatch | implemented (0.5.0) |
| K-025 | Semantic compiler refactor: modules, context, diagnostic codes | implemented (0.5.0) |
| K-005 | Memory reclamation without a tracing GC | future |
| K-006 | Exceptions | rejected |
| K-007 | Bare null / implicit nullability | rejected |
| K-008 | Truthiness | rejected |
| K-009 | Implicit numeric coercion | rejected |
| K-010 | Structural equality and printing for aggregates | future |
| K-011 | Or-patterns, guards, reachability | future |
| K-012 | Comptime / macros | experimental |
| K-013 | Multiple dispatch | experimental |
| K-014 | Typed IR and optimisation pipeline | future |
| K-015 | Incremental parsing, IDE/LSP tooling | future |
| K-016 | Structured concurrency with effects | future |
| K-017 | Growable lists, maps, string builders | future |
| K-018 | Package manager, registry | future |
| K-019 | Wasm GC, component model, WASI | future |
| K-020 | Translation frontends into a Romeo IR | future |
| K-021 | Property tests, fuzzing, differential tests, model checking | future |
| K-024 | Target staged compiler architecture (design only) | future |
| K-022 | Formatter, linter, REPL, debugger, profiler, test runner, docs, LSP | future |

Use `node tools/kb.mjs show <id>` for the full reasoning behind any row.
