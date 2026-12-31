import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStage, checkStage } from '../src/pipeline.js'
import { emitWasm } from '../src/wasm.js'
import { instantiate } from '../src/runner.js'

function emit(source, foldConstants) {
  const parsed = parseStage(source)
  assert.equal(parsed.errors.length, 0)
  const checked = checkStage(parsed.ast)
  assert.equal(checked.errors.length, 0)
  return emitWasm({ ...parsed.ast, fns: [...parsed.ast.fns, ...checked.instances] }, { foldConstants })
}
test('arithmetic folding preserves wrapping and floating point results', async () => {
  const source = `
fn integer() -> i32 { (2147483647 + 2) * 3 - 7 }
fn decimal() -> f64 { (1.25 + 2.5) * 4.0 }
fn mixed(x: i32) -> i32 { x + (2 * 3 + 4) }
`
  const optimized = emit(source, true), plain = emit(source, false)
  assert.ok(optimized.length < plain.length)
  const a = await instantiate(optimized), b = await instantiate(plain)
  for (const name of ['integer', 'decimal', 'mixed']) assert.equal(a[name](42), b[name](42))
})
test('division traps and host calls remain observable', async () => {
  const source = `fn trap() -> i32 { (2 + 3) / 0 }
fn effect() -> str needs { Host } { host_call("value", "null") }`
  let calls = 0
  const a = await instantiate(emit(source, true), { host: { value: () => ++calls } })
  assert.throws(() => a.trap(), WebAssembly.RuntimeError)
  a.effect()
  assert.equal(calls, 1)
})

test('generated wrapping arithmetic agrees with optimizer disabled', async () => {
  let state = 0x13ab7841
  const random = max => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5
    return (state >>> 0) % max
  }
  function expression(depth) {
    if (depth === 0 || random(4) === 0) return String((random(2) ? -1 : 1) * random(50000))
    const op = ['+', '-', '*'][random(3)]
    return `(${expression(depth - 1)} ${op} ${expression(depth - 1)})`
  }
  for (let i = 0; i < 60; i++) {
    const source = `fn value() -> i32 { ${expression(3)} }`
    const optimized = await instantiate(emit(source, true))
    const baseline = await instantiate(emit(source, false))
    assert.equal(optimized.value(), baseline.value(), `expression ${i}: ${source}`)
  }
})

test('literal numeric comparisons and boolean negation fold without changing results', async () => {
  const source = `fn integers() -> bool { !(2 * 3 > 7) && (3 * 4 == 12) && (true != false) }
fn floats() -> bool { (1.5 * 2.0 >= 3.0) && !(1.0 > 2.0) }`
  const optimized = await instantiate(emit(source, true))
  const baseline = await instantiate(emit(source, false))
  for (const name of ['integers', 'floats']) assert.equal(optimized[name](), baseline[name]())
  assert.equal(optimized.integers(), 1)
  assert.equal(optimized.floats(), 1)
})
