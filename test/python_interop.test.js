import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compile } from '../src/pipeline.js'
import { run } from '../src/runner.js'
import { createPythonHost } from '../src/python-host.js'

test('numeric and JSON string conversions round trip', async () => {
  const result = compile('fn main() -> i32 { parse_i32(json_unquote(json_quote("42"))) }')
  assert.ok(result.ok)
  const values = []
  await run(result.wasm, { print: v => values.push(v) })
  const { instantiate } = await import('../src/runner.js')
  assert.equal((await instantiate(result.wasm)).main(), 42)
  const bad = compile('fn main() -> f64 { parse_f64("invalid") }')
  await assert.rejects(() => run(bad.wasm), /Invalid f64/)
})

test('Python calls support chained objects and structured results', async t => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const probe = spawnSync(python, ['--version'], { encoding: 'utf8' })
  if (probe.error || probe.status !== 0) return t.skip('Python subprocess unavailable')
  const { compileProject } = await import('../src/project.js')
  const file = fileURLToPath(new URL('../examples/python_libraries.romeo', import.meta.url))
  const result = compileProject(file)
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  const output = []
  await run(result.wasm, { host: createPythonHost({ python }), print: v => output.push(v) })
  assert.deepEqual(output, ['Mean', '5', 'Romeo', '3', '9'])
})
