// Regression fixtures recorded at 0.5.0 before the semantic refactor.
// They guard behavior, diagnostics, error locations and Wasm validity.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { compile } from '../src/index.js'
import { run, formatErrors } from '../src/runner.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixtures = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/regression.json'), 'utf8'))

describe('regression fixtures', () => {
  for (const f of fixtures.valid) {
    test(`valid: ${f.name}`, async () => {
      const result = compile(f.source)
      assert.equal(result.ok, true, result.ok ? '' : formatErrors(result.errors))
      assert.equal(WebAssembly.validate(result.wasm), true)
      const out = []
      await run(result.wasm, { print: (v) => out.push(v) })
      assert.deepEqual(out, f.output)
    })
  }
  for (const f of fixtures.invalid) {
    test(`invalid: ${f.name}`, () => {
      const result = compile(f.source)
      assert.equal(result.ok, false, 'expected compilation to fail')
      const err = result.errors[0]
      assert.ok(err, 'expected at least one diagnostic')
      assert.equal(err.line, f.line)
      assert.equal(err.col, f.col)
      assert.equal(err.code, f.code)
      assert.ok(err.message.includes(f.message), `got: ${err.message}`)
      assert.equal(err.severity, 'error')
      assert.equal(typeof err.context.stage, 'string')
    })
  }
})
