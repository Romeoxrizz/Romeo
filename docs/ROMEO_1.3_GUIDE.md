# Romeo 1.3 tooling guide

## Python-style simplicity

Write functions with indentation, explicit types and short expressions.

```text
def square(x: f64) -> f64:
    x * x
```

Use `let` for local variables. The final expression is the result.
See the [syntax reference](AI_LANGUAGE_GUIDE.md) for loops and conditions.

## Performance-oriented execution

Romeo compiles to WebAssembly. Numeric functions can be called repeatedly
within an instance. Run `npm run bench` for local numeric measurements.
The [benchmark guide](ROMEO_1.1_GUIDE.md#benchmarks) explains the comparison.
Performance depends on the workload and host.

## Straightforward tools

Create a project, run its tests and execute it with

```sh
node src/cli.js init my-project
node src/cli.js test my-project/main.romeo
node src/cli.js run my-project/main.romeo
```

Functions named `test_*` in the entry file are discovered automatically.
They take no arguments and return `bool` or void. Each test gets a fresh
WebAssembly instance. A false result or runtime error fails the test.
Use `--json` for machine-readable results.

## JavaScript and the web

Generate a self-contained module directory

```sh
node src/cli.js web my-project/main.romeo -o my-web
```

Import the module from Node or from a browser page served over HTTP.

```js
import { loadRomeo } from './my-web/module.mjs'
const romeo = await loadRomeo()
console.log(romeo.add(2, 3))
```

The returned functions use the raw WebAssembly calling convention.
Numbers pass directly, booleans use 0 or 1, and strings and arrays are
pointers into exported memory. The generated module exports
`readRomeoString` for decoding strings. The generated HTML lists exports.
For app scaffolding, see the [app guide](ROMEO_1.1_GUIDE.md).

## Reusable packages

```sh
node src/cli.js pkg list
node src/cli.js pkg add math --project my-project
```

Import packages using `use "math"` at the top of a file.
There are 21 bundled starter packages. Local package authoring is described
in the [package guide](ROMEO_1.1_GUIDE.md#packages).

## Python and numerical integration

The [Python bridge guide](ROMEO_1.2_GUIDE.md) covers calling Romeo from
Python, NumPy examples and C++ integration.
