# Romeo tasks and concurrency

Romeo has two task APIs. The host-side `TaskScope` coordinates asynchronous
host I/O. The `tasks` package runs selected Romeo functions in separate Node
worker threads, so CPU-bound Wasm functions can execute in parallel. Romeo's
ordinary Wasm function call remains synchronous.

## Parallel Romeo functions

Import the package and write task entry points using scalar parameters and
results (`i32`, `f64`, `bool`, `str`, or `void`). The convenience functions
below handle `i32 -> i32` tasks:

```romeo
use "tasks"

fn square(x: i32) -> i32 { x * x }

fn main() -> i32 needs { Host, Task } {
  let a = tasks_spawn_i32("square", 12)
  let b = tasks_spawn_i32("square", 20)
  let result = tasks_join_i32(a) + tasks_join_i32(b)
  let completed = tasks_wait_all()
  result
}
```

Create the host adapter with the same compiled Wasm bytes and pass its host map
to the normal Romeo runner:

```js
import { compile } from './src/index.js'
import { instantiate } from './src/runner.js'
import { createParallelWasmHost } from './src/parallel-host.js'

const result = compile(source)
if (!result.ok) throw new Error(result.errors.map(error => error.message).join('\n'))
const parallel = createParallelWasmHost(result.wasm)
try {
  const exports = await instantiate(result.wasm, { host: parallel.host })
  console.log(exports.main())
} finally {
  await parallel.close()
}
```

`tasks_spawn_i32` starts an isolated Wasm instance on a worker and returns an
integer handle. `tasks_join_i32` blocks the calling Wasm thread until that
worker finishes and returns its `i32`; worker failures are rethrown at join.
For other signatures, use `tasks_spawn(entry, signature, args_json)`. The
signature format is `i32,f64,bool->str`; zero-argument functions use
`->result`. `args_json` must be a JSON array matching the parameter types.
Join using `tasks_join_i32`, `tasks_join_f64`, `tasks_join_bool`,
`tasks_join_str`, or `tasks_join_void` for the declared result type.
`tasks_cancel` terminates an unfinished worker. `tasks_wait_all` waits for all
unjoined workers and returns their successful completion count. Use `close()`
in a `finally` block so outstanding workers are terminated if the host call
fails.

Workers have separate Wasm memories. They share no Romeo heap objects; scalar
arguments and results cross the boundary by value. String arguments/results
are copied into/out of the worker memory. Arrays, structs, enums and arbitrary
host callbacks cannot cross this boundary. Task workers cannot use `Stdio` or
`Host` effects. A worker's result transfer is limited to 64 KiB. Join defaults
to a 30-second timeout, configurable with `createParallelWasmHost(wasm,
{ timeoutMs })`. Worker cancellation is immediate termination, so worker
cleanup code does not run. The adapter is Node-only and creates one worker per
task; it does not yet offer a browser worker pool, `async`/`await`, or Romeo
language-level task groups. Task package calls require `Host` and `Task`
effects because the package uses the host-call bridge.

## Host asynchronous scopes

JavaScript embedders can use `TaskScope` for asynchronous I/O and host work:

```js
import { TaskScope } from './src/tasks.js'

const result = await TaskScope.run(async scope => {
  scope.spawn(async signal => fetch('/status', { signal }))
  return scope.race([
    async signal => fetch('/replica-a', { signal }),
    async signal => fetch('/replica-b', { signal }),
  ])
})
```

`TaskScope.run` waits for every child before it returns. If the body throws, it
aborts its children, waits for cancellation cleanup, and rethrows. Child
failures are collected after all children settle. `scope.race` returns the
first settled result, cancels the remaining candidates, and waits for cleanup.
Cancellation is cooperative for these host callbacks: callbacks must observe
their `AbortSignal` and finish cleanup.
