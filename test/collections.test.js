import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync, execFileSync } from 'node:child_process'
import { compileProject } from '../src/project.js'
import { emitProjectC } from '../src/native-c.js'
import { run } from '../src/runner.js'

const fixture = fileURLToPath(new URL('./fixtures/collections_suite.romeo', import.meta.url))
const expected = Array(5).fill('true')

test('generic collections and algorithms on WebAssembly', async () => {
  const result = compileProject(fixture)
  assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'))
  assert.equal(WebAssembly.validate(result.wasm), true)
  const output = []
  await run(result.wasm, { print: value => output.push(value) })
  assert.deepEqual(output, expected)
})

const cc = process.env.CC || 'cc'
const hasCC = spawnSync(cc, ['--version']).status === 0
test('generic collections and block match arms on native C', { skip: !hasCC }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-collections-'))
  try {
    const source = join(dir, 'program.c'), binary = join(dir, 'program')
    writeFileSync(source, emitProjectC(fixture))
    execFileSync(cc, ['-std=c11', '-O2', source, '-lm', '-o', binary])
    const output = execFileSync(binary, { encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(output, expected)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
