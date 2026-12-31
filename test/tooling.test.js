import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initProject, initAiProject, runTests, buildWeb } from '../src/tooling.js'
import { compile } from '../src/index.js'
import { compileProject } from '../src/project.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-tooling-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('project scaffold compiles and tests run independently', async t => {
  const root = fixture(t)
  const dir = initProject(join(root, 'project'))
  const source = readFileSync(join(dir, 'main.romeo'), 'utf8')
  const compiled = compile(source)
  assert.equal(compiled.ok, true)
  assert.deepEqual((await runTests(source, compiled.wasm)).map(r => [r.name, r.ok]), [['test_add', true]])
  assert.throws(() => initProject(dir), /must be empty/)
})
test('AI project template compiles and its gradient test passes', async t => {
  const dir = initAiProject(join(fixture(t), 'ai-project'))
  const file = join(dir, 'main.romeo')
  const compiled = compileProject(file)
  assert.equal(compiled.ok, true, compiled.errors.map(error => error.message).join('\n'))
  const source = readFileSync(file, 'utf8')
  const results = await runTests(source, compiled.wasm)
  assert.deepEqual(results.map(result => [result.name, result.ok]), [['test_square_gradient', true]])
})
test('test failures and traps are reported', async () => {
  const source = 'fn test_false() -> bool { false } fn test_trap() { let x = 1 / 0 }'
  const compiled = compile(source)
  assert.equal(compiled.ok, true)
  const tests = await runTests(source, compiled.wasm)
  assert.deepEqual(tests.map(t => t.ok), [false, false])
  assert.ok(tests[1].error)
})
test('JavaScript module loads in Node', async t => {
  const root = fixture(t)
  const compiled = compile('fn add(a: i32, b: i32) -> i32 { a + b }')
  const dir = buildWeb(compiled.wasm, join(root, 'web'))
  const { loadRomeo } = await import(pathToFileURL(join(dir, 'module.mjs')).href)
  const exports = await loadRomeo()
  assert.equal(exports.add(7, 8), 15)
})
