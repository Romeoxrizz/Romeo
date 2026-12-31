import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { compile, interpret, RomeoRuntimeError } from '../src/index.js'
import { instantiate } from '../src/runner.js'

test('reference interpreter handles recursion, lexical scopes, loops and output', async () => {
  const source = `fn factorial(n: i32) -> i32 {
  if n <= 1 { 1 } else { n * factorial(n - 1) }
}
fn main() -> i32 needs { Stdio } {
  let total = 0
  for i in 1..=5 {
    let value = factorial(i)
    total += value
  }
  let xs = [1, 2, 3]
  let each = 0
  for x in xs { each += x }
  if each == 6 { print("scopes-ok") }
  total + each
}`
  const interpreted = interpret(source)
  assert.equal(interpreted.value, 159)
  assert.deepEqual(interpreted.output, ['scopes-ok'])
  const compiled = compile(source)
  assert.equal(compiled.ok, true, compiled.errors.map(error => error.message).join('\n'))
  const exports = await instantiate(compiled.wasm, { print() {} })
  assert.equal(exports.main(), interpreted.value)
})

test('reference interpreter matches struct mutation and enum pattern results', async () => {
  const source = `struct Point { x: i32, y: i32 }
enum Choice { Empty, Point(Point) }
fn main() -> i32 {
  let p = Point { x: 3, y: 4 }
  let alias = p
  alias.x = 9
  let selected = Choice::Point(alias)
  match selected {
    Choice::Empty => 0,
    Choice::Point(point) => point.x + point.y,
  }
}`
  const interpreted = interpret(source)
  const compiled = compile(source)
  assert.equal(compiled.ok, true, compiled.errors.map(error => error.message).join('\n'))
  const exports = await instantiate(compiled.wasm)
  assert.equal(interpreted.value, 13)
  assert.equal(exports.main(), interpreted.value)
})

test('reference interpreter reports coded runtime errors with Romeo call frames', () => {
  const source = `fn divide(a: i32, b: i32) -> i32 { a / b }
fn main() -> i32 { divide(4, 0) }`
  assert.throws(() => interpret(source), error => {
    assert.ok(error instanceof RomeoRuntimeError)
    assert.equal(error.code, 'R0019')
    assert.equal(error.message, 'integer division by zero')
    assert.deepEqual(error.stackFrames.map(frame => frame.name), ['divide', 'main'])
    assert.ok(error.line > 0)
    return true
  })
})

test('reference interpreter reports type-checking diagnostics before execution', () => {
  assert.throws(() => interpret('fn main() -> i32 { true + 2 }'), error => {
    assert.equal(error.name, 'RomeoError')
    assert.match(error.message, /expects/)
    return true
  })
})

test('Romeo CLI exposes the interpreter with JSON arguments and results', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = resolve(root, 'src/cli.js')
  const example = resolve(root, 'examples/fib.romeo')
  const result = spawnSync(process.execPath, [cli, 'interpret', example, '--fn', 'fib', '--args', '[10]', '--json'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, command: 'interpret', file: example, entry: 'fib', output: [], value: 55 })
})
