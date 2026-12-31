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
import { nativeCompilerArgs } from '../src/native-build.js'
import { documentSymbolsFor } from '../src/language-service.js'

const fixture = fileURLToPath(new URL('./fixtures/growth_suite.romeo', import.meta.url))
test('growable vectors and hash maps on WebAssembly', async () => {
  const result = compileProject(fixture)
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  const output = []
  await run(result.wasm, { print: value => output.push(value) })
  assert.deepEqual(output, ['true', 'true'])
})
const cc = process.env.CC || 'cc'
test('growable vectors and hash maps on native C', { skip: spawnSync(cc, ['--version']).status !== 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-growth-'))
  try {
    const source = join(dir, 'program.c'), exe = join(dir, process.platform === 'win32' ? 'program.exe' : 'program')
    writeFileSync(source, emitProjectC(fixture))
    execFileSync(cc, ['-std=c11', source, '-lm', '-o', exe])
    assert.equal(execFileSync(exe, { encoding: 'utf8' }).trim(), 'true\ntrue')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('native target flags preserve paths as individual arguments', () => {
  assert.deepEqual(nativeCompilerArgs({ input: 'a b.c', output: 'a b', debug: true,
    target: 'aarch64-apple-darwin', sysroot: '/some path' }),
  ['-std=c11', '-g', '-O0', '--target=aarch64-apple-darwin', '--sysroot=/some path', '-o', 'a b', 'a b.c', '-lm'])
  assert.throws(() => nativeCompilerArgs({ target: 'bad target' }), /target/)
})

test('document symbols select declaration names', () => {
  const source = 'const N = 1\nstruct Point { x: i32 }\nenum Choice { A }\nfn run() -> i32 { N }'
  const symbols = documentSymbolsFor(source)
  assert.deepEqual(symbols.map(s => s.name), ['N', 'Point', 'Choice', 'run'])
  for (const { name, range } of symbols)
    assert.equal(source.split('\n')[range.start.line].slice(range.start.character, range.end.character), name)
})
