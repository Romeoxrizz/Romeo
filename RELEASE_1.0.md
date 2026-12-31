# Romeo 1.0.0

## Changes

- The CLI `check` command now stops after parsing and type/effect checking. It skips WebAssembly generation and validation.
- The JavaScript API exports `checkSource(source, options)`, which returns `{ ok, errors }`.
- Package and compiler version identifiers now report 1.0.0.

## Getting started

Run `node src/cli.js check examples/hello.romeo` to check a program.
Run `node src/cli.js run examples/hello.romeo` to compile and execute it.
Run `npm test` to execute the test suite. Node 18 or newer is required.

## Scope

This release retains the 0.5 language syntax and WebAssembly backend. The
version number does not establish a performance guarantee or independently
verified production readiness. Benchmark results depend on the program and host.
