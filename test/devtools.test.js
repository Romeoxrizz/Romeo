import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { compile } from '../src/pipeline.js'
import { runProperties } from '../src/property-testing.js'
import { checkIncremental } from '../src/incremental.js'
import { benchmark } from '../src/benchmark.js'
import { deriveJson } from '../src/derive-json.js'
import { deriveEq } from '../src/derive-eq.js'
import { deriveDefault } from '../src/derive-default.js'
import { deriveSchema } from '../src/derive-schema.js'
import { instantiate } from '../src/runner.js'

test('property failures shrink and replay deterministically', async () => {
  const source = 'fn prop_positive(x: i32) -> bool { x >= 0 }'
  const result = compile(source)
  assert.ok(result.ok)
  const [failure] = await runProperties(source, result.wasm, { seed: 42, cases: 20 })
  assert.equal(failure.ok, false)
  assert.deepEqual(failure.replay, { name: 'prop_positive', args: [-1] })
  const [replay] = await runProperties(source, result.wasm, { replay: failure.replay })
  assert.equal(replay.ok, false)
})

test('incremental checks reuse successes and invalidate edits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-incremental-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'main.romeo'), good = 'fn main() -> i32 { 1 }'
  writeFileSync(file, good)
  assert.equal(checkIncremental(file, good).cached, false)
  assert.equal(checkIncremental(file, good).cached, true)
  const bad = 'fn main() -> i32 { false }'
  writeFileSync(file, bad)
  assert.equal(checkIncremental(file, bad).ok, false)
})
test('CLI incremental check returns stable JSON cache state', t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-incremental-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'main.romeo')
  writeFileSync(file, 'fn main() -> i32 { 42 }\n')
  function check() {
    const result = spawnSync(process.execPath, ['src/cli.js', 'check', file, '--incremental', '--json'], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8'
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  assert.equal(check().cached, false)
  assert.equal(check().cached, true)
})

test('benchmark reports checked function result', async () => {
  const source = 'fn work() -> i32 { 42 }'
  const result = compile(source)
  const report = await benchmark(source, result.wasm, { entry: 'work', iterations: 10, warmup: 1, samples: 2 })
  assert.equal(report.result, 42)
  assert.ok(report.medianNsPerCall >= 0)
})
test('generated JSON codecs round-trip scalar structs', async () => {
  const source = `struct Row { name: str, count: i32, valid: bool }
    fn main() -> bool {
      let row = Row { name: "a", count: 3, valid: true }
      let copy = json_decode_Row(json_encode_Row(row))
      copy.name == "a" && copy.count == 3 && copy.valid
    }`
  const result = compile(deriveJson(source))
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  assert.equal((await instantiate(result.wasm)).main(), 1)
  assert.throws(() => deriveJson('struct Row { values: [i32; 2] }'), /scalar fields/)
})
test('generated equality helpers compare scalar struct fields', async () => {
  const source = `struct Row { name: str, count: i32, valid: bool }
    fn main() -> bool {
      let a = Row { name: "same", count: 3, valid: true }
      let b = Row { name: "same", count: 3, valid: true }
      let c = Row { name: "different", count: 3, valid: true }
      eq_Row(a, b) && !eq_Row(a, c)
    }`
  const result = compile(deriveEq(source))
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  assert.equal((await instantiate(result.wasm)).main(), 1)
  assert.throws(() => deriveEq('struct Row<T> { value: T }'), /non-generic structs/)
})
test('generated defaults construct scalar structs with explicit zero values', async () => {
  const source = `struct Settings { name: str, count: i32, ratio: f64, enabled: bool }
    fn main() -> bool {
      let value = default_Settings()
      value.name == "" && value.count == 0 && value.ratio == 0.0 && !value.enabled
    }`
  const result = compile(deriveDefault(source))
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  assert.equal((await instantiate(result.wasm)).main(), 1)
  assert.throws(() => deriveDefault('struct Row<T> { value: T }'), /non-generic structs/)
  assert.throws(() => deriveDefault('struct Row { value: i32 } fn default_Row() -> i32 { 1 }'), /already exists/)
})
test('generated JSON Schema is a reviewable string matching struct fields', async () => {
  const source = `struct Row { name: str, count: i32, valid: bool }
    fn main() -> i32 { len(schema_Row()) }`
  const result = compile(deriveSchema(source))
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  assert.ok((await instantiate(result.wasm)).main() > 0)
  const generated = deriveSchema(source)
  assert.ok(generated.includes('\\"additionalProperties\\":false'))
  assert.ok(generated.includes('\\"count\\":{\\"type\\":\\"integer\\"}'))
  assert.throws(() => deriveSchema('struct Row { values: [i32; 2] }'), /scalar fields/)
})
test('scalar-returning functions reclaim temporary heap space on all exits', async () => {
  const source = `fn temporary(n: i32) -> i32 {
      let text = "temporary-" + to_str(n)
      if n < 0 { return len(text) }
      len(text)
    }
    fn keep(n: i32) -> str { "kept-" + to_str(n) }`
  const result = compile(source)
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  const exports = await instantiate(result.wasm)
  const start = exports.__alloc(0)
  for (let i = 0; i < 200; i++) assert.equal(exports.temporary(i), 10 + String(i).length)
  assert.equal(exports.temporary(-7), 12)
  assert.equal(exports.__alloc(0), start)
  const kept = exports.keep(5)
  assert.ok(kept > start)
  for (let i = 0; i < 30; i++) exports.temporary(i)
  const view = new DataView(exports.memory.buffer)
  const length = view.getInt32(kept, true)
  assert.equal(new TextDecoder().decode(new Uint8Array(exports.memory.buffer, kept + 4, length)), 'kept-5')
})
test('heap reclamation is disabled across reentrant host callbacks', async () => {
  const result = compile('fn hosty(n: i32) -> i32 needs { Stdio } { print("callback")\n let s = "x" + to_str(n)\n len(s) }')
  assert.ok(result.ok, result.errors.map(e => e.message).join('\n'))
  let exports, hostPointer = 0
  exports = await instantiate(result.wasm, { print: () => { hostPointer = exports.__alloc(8); new DataView(exports.memory.buffer).setInt32(hostPointer, 0x12345678, true) } })
  assert.equal(exports.hosty(7), 2)
  assert.ok(exports.__alloc(0) > hostPointer)
  assert.equal(new DataView(exports.memory.buffer).getInt32(hostPointer, true), 0x12345678)
})
