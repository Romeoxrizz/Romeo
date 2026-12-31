# Romeo syntax reference for code generation

Prefer indentation syntax for new examples. Use explicit parameter and
return types, four spaces per block and `let` for local declarations.
Use `needs Stdio` on functions that print.

## Functions and conditions

```text
def clamp(x: f64, lo: f64, hi: f64) -> f64:
    if x < lo:
        lo
    elif x > hi:
        hi
    else:
        x
```

The final expression supplies the return value. Explicit `return` also works.

## Loops

```text
def sum4(values: [f64; 4]) -> f64:
    let total = 0.0
    for i in range(4):
        total += values[i]
    total
```

Array lengths are part of the type. Supported range headers use
`range(stop)` or `range(start, stop)`.

## Packages

```text
use "ml"

def predict(x: [f64; 4], weights: [f64; 4], bias: f64) -> f64:
    ml_relu(ml_linear4(x, weights, bias))
```

Use `node src/cli.js pkg list` to discover bundled package names.
Package functions use the package name as a prefix in most cases.
Read `packages/<name>/src.romeo` for exact signatures.

## Check generated code

```sh
node src/cli.js check example.romeo --json
node src/cli.js run example.romeo --json
```

The check command reports compiler diagnostics. The run command requires
a `main` function unless an entry is supplied with `--fn`.
Romeo is statically typed and does not accept arbitrary Python syntax.
