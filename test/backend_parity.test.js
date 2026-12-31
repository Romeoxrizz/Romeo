import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { compile } from '../src/pipeline.js'
import { emitC } from '../src/native-c.js'
import { interpret } from '../src/interpreter.js'
import { instantiate } from '../src/runner.js'

const source = `fn make() -> str {
  let kept = "still-valid"
  for i in 0..50000 { let temporary = "temporary-" + "allocation" }
  kept
}
fn main() needs { Stdio } {
  print(make())
  let total = 0
  for i in 0..4 { total = total + i }
  print(total)
}`

test('interpreter and WebAssembly agree on loop allocation and escaping output', async () => {
  const interpreted = []
  interpret(source, { print: value => interpreted.push(String(value)) })
  const compiled = compile(source)
  assert.ok(compiled.ok, compiled.errors.map(error => error.message).join('\n'))
  const output = []
  const exports = await instantiate(compiled.wasm, { print: value => output.push(String(value)) })
  const before = exports.__alloc(0)
  const kept = exports.make()
  const after = exports.__alloc(0)
  assert.equal(after, before, 'temporary loop strings must be reclaimed')
  const view = new DataView(exports.memory.buffer)
  const length = view.getInt32(kept, true)
  assert.equal(new TextDecoder().decode(new Uint8Array(exports.memory.buffer, kept + 4, length)), 'still-valid')
  exports.main()
  assert.deepEqual(output, interpreted)
})

const cc = process.env.CC || 'cc'
test('native C agrees with interpreter and WebAssembly for reclaimable loops',
  { skip: spawnSync(cc, ['--version']).status !== 0 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-parity-'))
    try {
      const cFile = join(dir, 'program.c')
      const exe = join(dir, process.platform === 'win32' ? 'program.exe' : 'program')
      writeFileSync(cFile, emitC(source))
      execFileSync(cc, ['-std=c11', cFile, '-lm', '-o', exe])
      assert.equal(execFileSync(exe, { encoding: 'utf8' }), 'still-valid\n6\n')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
