import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSource, compile } from '../src/index.js'

test('checkSource accepts valid programs without returning a Wasm binary', () => {
  const result = checkSource('fn main() needs { Stdio } { print(42) }')
  assert.deepEqual(result, { ok: true, errors: [] })
  assert.equal('wasm' in result, false)
})

test('checkSource returns the same front-end diagnostics as compilation', () => {
  for (const source of ['fn main( {', 'fn main() { let x: bool = 1 }']) {
    const checked = checkSource(source)
    const compiled = compile(source)
    assert.equal(checked.ok, false)
    assert.equal(compiled.ok, false)
    assert.deepEqual(checked.errors, compiled.errors)
  }
})
