# Romeo reference interpreter

`interpret` runs a checked Romeo AST directly in JavaScript. It is intended for
debugging, small scripts, and differential tests against the WebAssembly backend;
it is not Romeo's optimizing or production runtime.

```js
import { interpret } from './src/index.js'

const result = interpret(`
fn factorial(n: i32) -> i32 {
  if n <= 1 { 1 } else { n * factorial(n - 1) }
}
fn main() -> i32 { factorial(6) }
`)
console.log(result.value) // 720
```

The interpreter parses and type/effect-checks the program before execution. It
supports Romeo functions and recursion, lexical scopes, scalar expressions,
arrays, structs, enums and matches, loops, string operations, `print`, JSON
builtins, and synchronous functions supplied through the `host` option. Its
semantics preserve Romeo's pointer-backed aggregate aliasing.

`interpret(source, options)` accepts `fn` (default `main`), `args`, `print`,
`host`, `maxCallDepth` (default 1024), and `maxSteps` (default 10,000,000). It
returns `{ value, output }`. `RomeoRuntimeError` includes a stable runtime code,
source line/column, and Romeo call frames. Compile-time errors remain
`RomeoError` values with the existing structured diagnostic fields.

This first interpreter does not support host keyboard/GPU/kernel imports,
`DenseBuffer` intrinsics, or every browser/Node runtime facility. It runs one
source unit and does not load `use` packages. Programs requiring those features
should use the Wasm runner. The interpreter is intentionally not used to claim
speed or lower memory use. Differential coverage currently compares recursion,
scopes, loops, output, structs, mutation, and enum matching against Wasm.
