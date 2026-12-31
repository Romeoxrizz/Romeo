<p align="center">
  <img src="assets/romeo-mark.svg" width="132" height="132" alt="Romeo logo">
</p>

<h1 align="center">Romeo</h1>

<p align="center">
  Romeo is a modern, statically typed programming language built for performance, WebAssembly, systems development, and AI-assisted software engineering.<br>
  Created by <strong>Udit Vashisht</strong>.
</p>

<p align="center">
  <a href="docs/ROMEO_SPEC.md">Language spec</a> ·
  <a href="examples/">Examples</a> ·
  <a href="docs/ROMEO_AI_CODING_AGENTS.md">AI workflow</a> ·
  <a href="docs/ROMEO_BENCHMARKS.md">Benchmarks</a> ·
  <a href="docs/ROMEO_CONTRIBUTING.md">Contributing</a>
</p>

> **Romeo 1.0.0 is released.** Write concise programs, get actionable compiler feedback, and verify changes with Romeo's CLI and project tools.

Romeo is designed for AI-assisted coding: its compact project maps, focused local guides,
structured diagnostics, and incremental checks help coding agents understand a project,
make targeted edits, and verify the result. Romeo has expression-oriented functions,
static types, explicit effect declarations, bounds-checked arrays and strings, and a
WebAssembly target. Its dependency-free JavaScript compiler provides fast feedback; an
optional native C build path is available for supported programs.

## Try Romeo

Requires Node.js 18 or later. No npm dependencies are needed.

```sh
git clone https://github.com/Romeoxrizz/romeo.git
cd romeo
node src/cli.js run examples/hello.romeo
```

The program prints `Hello, Romeo!`.

```sh
# Check source without running it
node src/cli.js check examples/fib.romeo

# Build a WebAssembly module
node src/cli.js build examples/fib.romeo -o /tmp/fib.wasm

# Run compiler and tooling checks
npm test

# See the AI-oriented local guide index and fetch a focused topic
node src/cli.js agent guide
node src/cli.js agent guide syntax
```

## What Romeo includes

- Static type checking, effect checking, structured diagnostics and a reference interpreter for a documented subset.
- WebAssembly compilation with runtime bounds checks; native C generation for supported programs.
- A CLI, browser playground, bundled packages, project setup and package-lock tooling.
- AI-oriented project maps, local version-matched guides, machine-readable verification and property tests.
- Python host integration for calling selected Python libraries from Romeo programs.

See the [language specification](docs/ROMEO_SPEC.md), [memory model](docs/ROMEO_MEMORY_MODEL.md),
[compiler stages](docs/ROMEO_COMPILER_STAGES.md), and [AI coding workflow](docs/ROMEO_AI_CODING_AGENTS.md).

## Built for an AI coding workflow

- Give an agent focused context with project maps and version-matched guides.
- Get structured compiler diagnostics that tools can inspect and act on.
- Check projects incrementally and run the same test suite locally.
- Build portable WebAssembly modules, with a native C path for supported programs.

The [language specification](docs/ROMEO_SPEC.md) describes Romeo's implemented syntax
and behavior. See the [memory model](docs/ROMEO_MEMORY_MODEL.md) and
[benchmarks](docs/ROMEO_BENCHMARKS.md) for implementation details and measured results.

## Native builds

A C compiler is required. For example, with GCC or Clang:

```sh
node src/cli.js native examples/fib.romeo -o /tmp/romeo-fib
/tmp/romeo-fib
```

The native backend supports a subset of the language and target effects. See the
[native guide](docs/ROMEO_3_2.md) before using it for a project.

## Contributing

Run the checks for your platform with `./tools/verify-local.sh` (Bash) or
`powershell -File tools/verify-local.ps1` (PowerShell). The [contributor guide](docs/ROMEO_CONTRIBUTING.md)
describes the compiler layout and development workflow.

Romeo was created by **Udit Vashisht**. Third-party materials retain their original
notices and licenses where they are used; see [LICENSE](LICENSE) and source-file notices.
