# Coding agents with Romeo

Romeo includes a repository guide and a reusable skill at
`skills/romeo/SKILL.md`. New projects created with `romeo init` or
`romeo ai new` receive `AGENTS.md`, `CLAUDE.md` and `.agents/skills/romeo/SKILL.md`.

For an existing project, run `romeo agent install PROJECT_DIR`. Existing
instruction files are preserved. From the source distribution use
`node src/cli.js` in place of `romeo`.

## Fast feedback

```bash
romeo agent context project .
romeo agent context syntax
romeo agent context ai
romeo agent context testing
romeo agent context packages
romeo agent guide
romeo agent guide effects
romeo agent guide memory
romeo agent map . --max-tokens 6000
romeo agent inspect main.romeo
romeo agent verify main.romeo --seed 42 --cases 1000
```

These commands return JSON. `agent map` returns compact file/import/API signatures
within an estimated token budget; it omits later files or symbols when the budget
is reached, so request a focused subdirectory map when needed. The estimate uses
serialized JSON bytes divided by four and is a planning bound, not a tokenizer
measurement. Project context includes source paths, the project
manifest, lockfile status, diagnostic code list, templates and suggested check
commands. Topic context includes real examples from the distribution. Inspection
lists imports, functions, effects and types without compiling.
Verification compiles once and runs the file's tests and properties. A failed
verification exits with code 1. Check `tested` to distinguish a successful
compile with no tests from a passing test run. Host-dependent tests may need
the normal Romeo host integration and are not automatically configured here.

`agent guide` lists topic-specific documentation shipped beside the compiler.
Request one topic, such as `romeo agent guide effects`, to get that source text in
JSON. This keeps language guidance aligned with the installed Romeo version and
lets an agent fetch one topic instead of loading every manual. Available guides
cover AI workflow, syntax, effects, memory, ownership design, testing, packages,
compiler stages and benchmarks. The ownership guide is explicitly a design
proposal; it does not mean ownership checking is implemented.

## Prompt for a coding agent

> Read AGENTS.md and the Romeo skill. Use `romeo agent context syntax` and
> `romeo agent context ai` and `romeo agent guide TOPIC` when needed. Inspect the target file, implement
> the requested change, and run `romeo agent verify`. Fix reported errors
> and report the tests actually run.

The skill provides instructions to a coding agent. Romeo does not include
an AI model or a hosted coding agent. Generation speed depends on the agent,
model and project size.
