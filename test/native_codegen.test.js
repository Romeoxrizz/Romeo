import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { emitC } from '../src/native-c.js'
import { compile } from '../src/pipeline.js'
import { instantiate } from '../src/runner.js'

const cc = process.env.CC || 'cc'
const hasCC = spawnSync(cc, ['--version']).status === 0
for (const [name, expected] of [
  ['text', 'delta: 2 vowels, weight 4\nrhythm: 0 vowels, weight 9\necho: 2 vowels, weight 2\ntotal weight = 15\n82\n6\nRomeo !\ntrue\ntrue\ntrue\n3\ntrue\ntrue\nadam\nmia\nzoe\n'],
  ['option_result', '42\nRomeo\n10\n-1\n5\ndivision by zero\n6\npending\n'],
  ['generics', 'max i32 = 7\nmax f64 = 2.5\nmax str = banana\nmin i32 = 4\nfirst i32 array = 10\nfirst f64 array = 1.25\nshared pair right = 42\n'],
]) {
  test('native compilation of ' + name, { skip: !hasCC }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-native-test-'))
    try {
      const source = readFileSync(new URL('../examples/' + name + '.romeo', import.meta.url), 'utf8')
      const c = join(dir, 'program.c'), exe = join(dir, 'program')
      writeFileSync(c, emitC(source))
      execFileSync(cc, ['-std=c11', c, '-lm', '-o', exe])
      assert.equal(execFileSync(exe, { encoding: 'utf8' }), expected)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
}
test('Wasm source input provider', async () => {
  const result = compile('fn main() needs { Stdio } { print(read_source()) }')
  assert.equal(result.ok, true)
  const output = []
  const exports = await instantiate(result.wasm, { host: { read_source: () => 'hello' }, print: x => output.push(x) })
  exports.main()
  assert.deepEqual(output, ['hello'])
})
