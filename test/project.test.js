import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { addPackage, compileProject, listPackages, lockPackages, packageStatus, updatePackage } from '../src/project.js'
import { run } from '../src/runner.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-project-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('all bundled packages compile together', t => {
  const dir = fixture(t)
  const file = join(dir, 'main.romeo')
  const packages = listPackages()
  assert.ok(packages.length >= 50)
  writeFileSync(file, packages.map(p => 'use "' + p.name + '"').join('\n') + '\nfn main() {}')
  assert.equal(compileProject(file).ok, true)
})
test('bundled collection and date functions execute', async t => {
  const dir = fixture(t)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, `use "sort"
use "search"
use "calendar"
use "vector2"
fn main() needs { Stdio } {
  let xs = [4, 1, 3, 2]
  sort_insertion4(xs)
  print(search_binary4(xs, 3))
  print(xs[0])
  print(calendar_days_in_month(2024, 2))
  let v = Vec2 { x: 3.0, y: 4.0 }
  print(vec2_length_squared(v))
}`)
  const result = compileProject(file)
  assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'))
  const output = []
  await run(result.wasm, { print: v => output.push(v) })
  assert.deepEqual(output, ['2', '1', '29', '25'])
})
test('local install and imports work with unsaved source', async t => {
  const dir = fixture(t)
  addPackage('math', dir)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, '')
  const result = compileProject(file, { sourceOverride: 'use "math"\nfn main() needs { Stdio } { print(math_gcd(48, 18)) }' })
  assert.equal(result.ok, true)
  const output = []
  await run(result.wasm, { print: v => output.push(v) })
  assert.deepEqual(output, ['6'])
  assert.ok(JSON.parse(readFileSync(join(dir, 'romeo.json'))).dependencies.math)
  assert.throws(() => addPackage('math', dir), /already installed/)
  const lock = JSON.parse(readFileSync(join(dir, 'romeo.lock'), 'utf8'))
  assert.equal(lock.lockVersion, 2)
  assert.match(lock.packages.math.integrity, /^sha256-[a-f0-9]{64}$/)
  assert.match(lock.packages.math.manifestIntegrity, /^sha256-[a-f0-9]{64}$/)
  assert.ok(Object.hasOwn(lock.packages, 'calendar'))
  assert.deepEqual(packageStatus(dir).changes, [])
})
test('locked local packages reject source or version drift', t => {
  const dir = fixture(t)
  addPackage('math', dir)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, 'use "math"\nfn main() {}')
  assert.equal(compileProject(file).ok, true)
  const source = join(dir, '.romeo/packages/math/src.romeo')
  writeFileSync(source, readFileSync(source, 'utf8') + '\n// changed after lock\n')
  assert.equal(packageStatus(dir).changes[0].kind, 'changed')
  assert.throws(() => compileProject(file), /integrity check failed for math/)
})
test('package update reports old and new versions and refreshes the lock', t => {
  const dir = fixture(t), candidate = fixture(t)
  addPackage('math', dir)
  writeFileSync(join(candidate, 'romeo-package.json'), JSON.stringify({ name: 'math', version: '9.1.0', entry: 'src.romeo' }))
  writeFileSync(join(candidate, 'src.romeo'), 'fn math_updated() -> i32 { 9 }\n')
  const update = updatePackage(candidate, dir)
  assert.equal(update.before.version, '1.0.0')
  assert.equal(update.after.version, '9.1.0')
  assert.notEqual(update.before.integrity, update.after.integrity)
  assert.deepEqual(packageStatus(dir).changes, [])
})
test('reproducible build check verifies and reports identical Wasm output', t => {
  const dir = fixture(t), file = join(dir, 'main.romeo'), out = join(dir, 'main.wasm')
  writeFileSync(file, 'fn main() -> i32 { 42 }\n')
  const cli = spawnSync(process.execPath, ['src/cli.js', 'build', file, '-o', out, '--verify-reproducible', '--json'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8'
  })
  assert.equal(cli.status, 0, cli.stderr)
  const report = JSON.parse(cli.stdout)
  assert.equal(report.reproducible, true)
  assert.match(report.sha256, /^[a-f0-9]{64}$/)
})
test('diagnostics identify the original file and line', t => {
  const dir = fixture(t)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, 'use "math"\nfn main() {\n  let x: bool = 1\n}')
  const result = compileProject(file, { checkOnly: true })
  assert.equal(result.ok, false)
  assert.equal(result.errors[0].file, file)
  assert.equal(result.errors[0].line, 3)
})
test('missing packages and cyclic imports report errors', t => {
  const dir = fixture(t)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, 'use "missing"\nfn main() {}')
  assert.throws(() => compileProject(file), /package not found/)
  addPackage('math', dir)
  writeFileSync(join(dir, '.romeo/packages/math/src.romeo'), 'use "math"\n')
  lockPackages(dir)
  writeFileSync(file, 'use "math"\nfn main() {}')
  assert.throws(() => compileProject(file), /Circular/)
})
