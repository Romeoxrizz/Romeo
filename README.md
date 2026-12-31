<p align="center">
  <img src="assets/romeo-mark.svg" width="132" height="132" alt="Romeo logo">
</p>

<h1 align="center">Romeo</h1>

<p align="center">
  A distinct, statically typed language for portable programs.<br>
  Created by <strong>Udit Vashisht</strong>.
</p>

<p align="center">
  <a href="docs/ROMEO_SPEC.md">Language spec</a> ·
  <a href="examples/">Examples</a> ·
  <a href="docs/ROMEO_AI_CODING_AGENTS.md">AI workflow</a> ·
  <a href="docs/ROMEO_BENCHMARKS.md">Benchmarks</a> ·
  <a href="docs/ROMEO_CONTRIBUTING.md">Contributing</a>
</p>

> **Status:** Romeo 1.0.0 is an actively developed language. Its syntax, compiler and tooling are available in this repository; check the specification and limitations below before relying on a feature.

Romeo has expression-oriented functions, static types, explicit effect declarations,
bounds-checked arrays and strings, and a WebAssembly target. The compiler is implemented
in dependency-free JavaScript. An optional native C build path is available for programs
supported by that backend.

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

## Current limits

- The compiler does not enforce full ownership or borrow checking. The ownership document is a proposal, not an implemented guarantee.
- The compiler reclaims temporary allocations at scalar function boundaries and in a narrow class of pure loop bodies. Escaping references can still accumulate; Romeo has no general ownership checker or tracing collector.
- Romeo functions are synchronous. Host-side task coordination does not add language-level async syntax or parallel WebAssembly execution.
- The standard packages and host integrations are growing; native code generation has a smaller supported surface than the WebAssembly path.
- Performance results cover specific workloads and machines. They do not establish that Romeo is generally faster or smaller than another language.

Read [known design limits](docs/ROMEO_MEMORY_MODEL.md), [benchmark methods and data](docs/ROMEO_BENCHMARKS.md), and the [project roadmap](ROADMAP.md).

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
