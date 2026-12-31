import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { compileProject } from '../src/project.js'
import { instantiate } from '../src/runner.js'
import { emitProjectC } from '../src/native-c.js'

const example = name => fileURLToPath(new URL('../examples/' + name, import.meta.url))

test('Romeo dense network trains to a small regression loss', async () => {
  const result = compileProject(example('ai_dense.romeo'))
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  const output = []
  const module = await instantiate(result.wasm, { print: value => output.push(value) })
  module.main()
  assert.equal(output[0], 'training loss')
  assert.ok(Number(output[1]) < 1e-8)
})

test('AI packages compile to native C with structs and arrays', () => {
  const c = emitProjectC(example('ai_dense.romeo'))
  assert.match(c, /struct rs_AiTape/)
  assert.match(c, /rf_ai_backward/)
})

test('AI package checks compile', () => {
  const result = compileProject(example('ai_checks.romeo'), { checkOnly: true })
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
})
