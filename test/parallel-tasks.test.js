import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addPackage, compileProject } from '../src/project.js'
import { instantiate } from '../src/runner.js'
import { createParallelWasmHost } from '../src/parallel-host.js'

function project(t, source) {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-parallel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  addPackage('tasks', dir)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, source)
  const result = compileProject(file)
  assert.equal(result.ok, true, result.errors.map(error => error.message).join('\n'))
  return result.wasm
}

test('Romeo task functions run concurrently in isolated Wasm workers and join typed i32 results', async t => {
  const wasm = project(t, `use "tasks"
fn twice(x: i32) -> i32 { x * 2 }
fn add_one(x: i32) -> i32 { x + 1 }
fn main() -> i32 needs { Host, Task } {
  let first = tasks_spawn_i32("twice", 21)
  let second = tasks_spawn_i32("add_one", 40)
  tasks_join_i32(first) + tasks_join_i32(second)
}`)
  const parallel = createParallelWasmHost(wasm)
  t.after(() => parallel.close())
  const exports = await instantiate(wasm, { host: parallel.host })
  assert.equal(exports.main(), 83)
})

test('cancelled Wasm workers report deterministic cancellation to join', async t => {
  const wasm = project(t, `use "tasks"
fn spin(x: i32) -> i32 {
  let i = 0
  while i < x { i += 1 }
  i
}
fn start() -> i32 needs { Host, Task } {
  tasks_spawn_i32("spin", 2147483647)
}`)
  const parallel = createParallelWasmHost(wasm)
  t.after(() => parallel.close())
  const exports = await instantiate(wasm, { host: parallel.host })
  const handle = exports.start()
  assert.equal(parallel.host.task_cancel({ handle }), true)
  assert.throws(() => parallel.host.task_join({ handle }), /Wasm task was cancelled/)
})

test('wait_all joins every outstanding worker and returns its completed count', async t => {
  const wasm = project(t, `use "tasks"
fn twice(x: i32) -> i32 { x * 2 }
fn main() -> i32 needs { Host, Task } {
  let first = tasks_spawn_i32("twice", 3)
  let second = tasks_spawn_i32("twice", 4)
  tasks_wait_all()
}`)
  const parallel = createParallelWasmHost(wasm)
  t.after(() => parallel.close())
  const exports = await instantiate(wasm, { host: parallel.host })
  assert.equal(exports.main(), 2)
})

test('worker entry failures reach the joining Romeo call', async t => {
  const wasm = project(t, `use "tasks"
fn main() -> i32 needs { Host, Task } {
  let handle = tasks_spawn_i32("missing", 0)
  tasks_join_i32(handle)
}`)
  const parallel = createParallelWasmHost(wasm)
  t.after(() => parallel.close())
  const exports = await instantiate(wasm, { host: parallel.host })
  assert.throws(() => exports.main(), /Wasm task failed: Task entry is not an exported function/)
})

test('typed worker signatures support multiple scalar arguments and scalar results', async t => {
  const wasm = project(t, `use "tasks"
fn combine(a: i32, b: f64, enabled: bool) -> f64 { if enabled { a as f64 + b } else { b } }
fn label(x: i32) -> str { "item-" + to_str(x) }
fn finish() {}
fn main() -> bool needs { Host, Task } {
  let number = tasks_spawn("combine", "i32,f64,bool->f64", "[40,2.5,true]")
  let text = tasks_spawn("label", "i32->str", "[7]")
  let empty = tasks_spawn("finish", "->void", "[]")
  let n = tasks_join_f64(number)
  let s = tasks_join_str(text)
  tasks_join_void(empty)
  n == 42.5 && s == "item-7"
}`)
  const parallel = createParallelWasmHost(wasm)
  t.after(() => parallel.close())
  const exports = await instantiate(wasm, { host: parallel.host })
  assert.equal(exports.main(), 1)
})
