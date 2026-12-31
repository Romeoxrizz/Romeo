import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/index.js'
import { instantiate } from '../src/runner.js'

test('pipeline lowers to ordinary calls', async () => {
  const defs = 'fn double(x: i32) -> i32 { x * 2 } fn add(x: i32, y: i32) -> i32 { x + y }'
  const piped = compile(defs + ' fn result() -> i32 { 5 |> double |> add(3) }')
  const plain = compile(defs + ' fn result() -> i32 { add(double(5), 3) }')
  assert.equal(piped.ok, true)
  assert.equal(plain.ok, true)
  assert.deepEqual(piped.wasm, plain.wasm)
  const instance = await instantiate(piped.wasm)
  assert.equal(instance.result(), 13)
})
