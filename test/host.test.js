import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/index.js'
import { instantiate } from '../src/runner.js'

test('host functions exchange JSON values', async () => {
  const result = compile('fn call() -> str needs { Host } { host_call("sum", "[2,3]") }')
  assert.equal(result.ok, true)
  const instance = await instantiate(result.wasm, { host: { sum: xs => xs.reduce((a, b) => a + b, 0) } })
  const p = instance.call()
  const view = new DataView(instance.memory.buffer)
  const n = view.getUint32(p, true)
  assert.equal(new TextDecoder().decode(new Uint8Array(instance.memory.buffer, p + 4, n)), '5')
})
test('host calls require the Host effect and report missing functions', async () => {
  assert.equal(compile('fn f() -> str { host_call("x", "null") }').ok, false)
  const result = compile('fn f() -> str needs { Host } { host_call("x", "null") }')
  const instance = await instantiate(result.wasm)
  assert.throws(() => instance.f(), /Unknown host function/)
})
