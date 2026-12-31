import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fuzzCompiler } from '../src/fuzz-compiler.js'

test('deterministic syntax fuzzing rejects malformed programs without compiler crashes', () => {
  const first = fuzzCompiler({ seed: 20261231, cases: 400 })
  const second = fuzzCompiler({ seed: 20261231, cases: 400 })
  assert.deepEqual(first, second)
  assert.equal(first.valid + first.rejected, 400)
  assert.ok(first.valid > 0)
  assert.ok(first.rejected > 0)
})
