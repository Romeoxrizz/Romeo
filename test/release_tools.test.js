import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emitC, emitProjectC } from '../src/native-c.js'
import { publishPackage, registryIndex, installVersion, exportRegistry } from '../src/registry.js'
import { buildNativeMobile } from '../src/native-mobile.js'
import { compile } from '../src/pipeline.js'
import { completions, diagnosticsFor, symbolsFor } from '../src/language-service.js'

test('native backend emits source locations and rejects unsupported types', () => {
  const c = emitC('fn main() needs { Stdio } { print(42) }', { sourceFile: '/tmp/main.romeo' })
  assert.match(c, /#line 1/)
  assert.match(c, /rf_main/)
  assert.throws(() => emitC('fn main() needs { Stdio } { print(parse_i32("42")) }'), /Native backend/)
})
test('native backend emits reference-based structs', () => {
  const c = emitC(`struct Point { x: i32 }
    fn main() needs { Stdio } {
      let p = Point { x: 2 }
      p.x = 3
      print(p.x)
    }`)
  assert.match(c, /struct rs_Point/)
  assert.match(c, /f_x/)
})
test('native backend emits array allocation, indexing and iteration', () => {
  const c = emitC(`fn sum(a: [i32; 3]) -> i32 {
    let total = 0
    for x in a { total += x }
    total
  }
  fn main() needs { Stdio } {
    let a = [2; 3]
    a[1] = 4
    print(sum(a))
  }`)
  assert.match(c, /r_index/)
  assert.match(c, /_repeat/)
  assert.match(c, /r_items_/)
})
test('native backend resolves bundled packages with per-file debug locations', () => {
  const file = fileURLToPath(new URL('../examples/native_packages.romeo', import.meta.url))
  const c = emitProjectC(file, { debug: true })
  assert.match(c, /rf_math_gcd/)
  assert.ok(c.includes('packages/math/src.romeo'))
  assert.ok(c.includes('examples/native_packages.romeo'))
})
test('registry publishes and installs an explicit version', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-registry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = fileURLToPath(new URL('../packages/math/', import.meta.url))
  publishPackage(root, join(dir, 'registry'))
  assert.equal(exportRegistry(join(dir, 'registry'), join(dir, 'site')), 1)
  const record = JSON.parse(readFileSync(join(dir, 'site/packages/math/1.0.0'), 'utf8'))
  assert.equal(record.manifest.name, 'math')
  assert.equal(registryIndex(join(dir, 'registry'))[0].name, 'math')
  await installVersion('math@1.0.0', join(dir, 'registry'), join(dir, 'project'))
  await assert.rejects(() => installVersion('math@9.0.0', join(dir, 'registry'), join(dir, 'project')))
})
test('native mobile generators include platform controls and bundled runtime', t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-mobile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = readFileSync(new URL('../examples/counter_app.romeo', import.meta.url), 'utf8')
  const result = compile(source)
  assert.ok(result.ok)
  for (const target of ['native-android', 'native-ios']) {
    const out = join(dir, target)
    buildNativeMobile(result.wasm, { target, output: out })
    const file = target === 'native-android' ? 'app/src/main/assets/bridge.js' : 'RomeoApp/Resources/bridge.js'
    assert.match(readFileSync(join(out, file), 'utf8'), /function romeoAction/)
    assert.ok(existsSync(join(out, target === 'native-android' ? 'app/build.gradle.kts' : 'project.yml')))
  }
})
test('language service returns diagnostics and symbols', () => {
  const source = 'def add(a: i32) -> i32:\n    a + 1\n'
  assert.equal(diagnosticsFor(source).length, 0)
  assert.equal(symbolsFor(source)[0].name, 'add')
  assert.ok(completions(source).includes('add'))
  assert.ok(diagnosticsFor('fn main( {').length)
})
