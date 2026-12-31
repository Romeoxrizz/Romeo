---
name: romeo
description: Write, run, test and iterate on Romeo programs and AI projects. Use when working with .romeo files or Romeo projects.
---

# Romeo development

1. Find the project root and read its AGENTS.md if present.
2. Run `romeo agent map . --max-tokens 6000` for compact file/API context on a large project. Use `romeo agent context project .` for manifest and lock status, and `romeo agent guide TOPIC` for focused version-matched docs (`syntax`, `effects`, `memory`, `ownership`, `testing`, `packages`, `compiler`, `benchmarks`, `ai`). Use `node src/cli.js` instead of `romeo` from a Romeo source checkout.
3. Search bundled packages with `romeo pkg search QUERY`. Import a package using `use "name"` on its own line.
4. Make a small change using existing project style. Prefer explicit types when inference is unclear.
5. Run `romeo agent verify FILE` for JSON diagnostics and tests in one compilation. Fix reported errors and repeat.
6. Use `romeo run FILE` for a requested runnable example. Use `romeo bench FILE --fn NAME` for a pure zero-argument function when measuring.
7. Report the commands run and any missing tests or dependencies.

## Conventions

- Brace syntax uses `fn add(a: i32, b: i32) -> i32 { a + b }`.
- Indented syntax begins with `#!romeo indent` and uses `def`.
- Printing requires `needs { Stdio }` in brace syntax.
- Use `test_` functions returning bool and `prop_` functions taking scalar inputs and returning bool.
- AI libraries are bundled packages. Check their actual source and examples before using an API.
- Native compilation has limited effect support. Use Wasm or the Python bridge where needed.
- Do not claim GPU performance or full self-hosting without measured evidence.
