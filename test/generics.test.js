// Romeo 0.5 tests: monomorphised generic functions, "did you mean" diagnostics and
// machine-readable (--json) CLI output.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { compile } from '../src/index.js'
import { run, formatErrors } from '../src/runner.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function compileOk(source) {
  const result = compile(source)
  assert.equal(result.ok, true, result.ok ? '' : 'unexpected errors:\n' + formatErrors(result.errors))
  assert.equal(WebAssembly.validate(result.wasm), true, 'emitted module must be valid WebAssembly')
  return result.wasm
}

async function runSource(source) {
  const wasm = compileOk(source)
  const out = []
  await run(wasm, { print: (v) => out.push(v) })
  return { out, wasm }
}

function compileErrors(source) {
  const result = compile(source)
  assert.equal(result.ok, false, 'expected a compile error, but the program compiled')
  return result.errors.map((e) => `${e.line}:${e.col} ${e.message}`)
}

function hasError(errors, text) {
  assert.ok(errors.some((e) => e.includes(text)), `expected an error containing ${JSON.stringify(text)}, got:\n${errors.join('\n')}`)
}

// ── generic functions ────────────────────────────────────────────────────────────────────────
describe('generic functions', () => {
  test('one template instantiates for several scalar types', async () => {
    const { out } = await runSource(`
      fn max<T>(a: T, b: T) -> T { if a > b { a } else { b } }
      fn main() needs { Stdio } {
        print(max(3, 7))
        print(max(2.5, 1.5))
        print(max("apple", "banana"))
      }
    `)
    assert.deepEqual(out, ['7', '2.5', 'banana'])
  })

  test('identity keeps struct, enum and array element types', async () => {
    const { out } = await runSource(`
      struct Box { v: i32 }
      enum Color { Red, Custom(i32) }
      fn id<T>(x: T) -> T { x }
      fn first<T>(a: [T; 2]) -> T { a[0] }
      fn main() needs { Stdio } {
        let b = Box { v: 1 }
        let c = id(b)
        c.v = 9
        print(b.v)
        let e = id(Color::Custom(4))
        match e { Color::Red => print(0), Color::Custom(v) => print(v) }
        print(first([1.5, 2.5]))
        print(first(["x", "y"]))
      }
    `)
    assert.deepEqual(out, ['9', '4', '1.5', 'x'])
  })

  test('type parameter used through an array parameter', async () => {
    const { out } = await runSource(`
      fn sum3<T>(a: [T; 3]) -> T { a[0] + a[1] + a[2] }
      fn main() needs { Stdio } {
        print(sum3([1, 2, 3]))
        print(sum3([0.5, 0.25, 0.25]))
      }
    `)
    assert.deepEqual(out, ['6', '1'])
  })

  test('a generic function can call another generic function', async () => {
    const { out } = await runSource(`
      fn id<T>(x: T) -> T { x }
      fn pair<T>(a: T, b: T) -> str { to_str(id(a)) + ":" + to_str(id(b)) }
      fn main() needs { Stdio } {
        print(pair(1, 2))
        print(pair("a", "b"))
      }
    `)
    assert.deepEqual(out, ['1:2', 'a:b'])
  })

  test('recursive generic function instantiates once per type', async () => {
    const { out } = await runSource(`
      fn countdown<T>(n: i32, seed: T) -> i32 {
        if n <= 0 { 0 } else { 1 + countdown(n - 1, seed) }
      }
      fn main() needs { Stdio } {
        print(countdown(5, 1))
        print(countdown(2, "x"))
      }
    `)
    assert.deepEqual(out, ['5', '2'])
  })

  test('effects of a generic function are checked per instantiation', async () => {
    const { out } = await runSource(`
      fn show<T>(x: T) -> T needs { Stdio } { print(x) x }
      fn main() needs { Stdio } { print(show(5)) print(show("s")) }
    `)
    assert.deepEqual(out, ['5', '5', 's', 's'])
  })

  test('each distinct instantiation becomes its own wasm function', () => {
    const wasm1 = compileOk('fn id<T>(x: T) -> T { x }\nfn main() -> i32 { id(1) }\n')
    const wasm2 = compileOk('fn id<T>(x: T) -> T { x }\nfn main() -> i32 { id(1) }\nfn other() -> str { id("a") }\n')
    assert.ok(wasm2.byteLength > wasm1.byteLength)
  })

  test('bad call sites are rejected with the concrete type', () => {
    const errs = compileErrors('fn f<T>(x: T, y: T) -> T { x }\nfn main() { let a = f(1, "a") }\n')
    hasError(errs, "argument 2 of 'f' must be i32, found str")
  })

  test('missing effect in a generic template is reported with the template name', () => {
    const errs = compileErrors('fn loud<T>(x: T) -> T { print(x) x }\nfn main() { let a = loud(1) }\n')
    hasError(errs, "fn 'loud' uses effect 'Stdio' (via 'print') but does not declare it; add needs { Stdio } to its signature")
  })

  test('declaration errors: unused, duplicate and shadowing type parameters', () => {
    hasError(compileErrors('fn f<T>(x: i32) -> i32 { x }\n'), "type parameter 'T' of 'f' must appear in a parameter type")
    hasError(compileErrors('fn f<T, T>(x: T) -> T { x }\n'), "duplicate type parameter 'T'")
    hasError(compileErrors('struct T { x: i32 }\nfn f<T>(x: T) -> T { x }\n'), "type parameter 'T' shadows a declared type")
  })

  test('type arguments are inferred, so a non-parameter type mismatch is reported', () => {
    const errs = compileErrors('fn f<T>(x: T) -> str { x }\nfn main() { let a = f(1) }\n')
    hasError(errs, "fn 'f' returns str, but its body has type i32")
  })

  test('a generic function cannot be named main', () => {
    hasError(compileErrors('fn main<T>(x: T) -> T { x }\n'), "fn 'main' cannot have type parameters")
  })
})

// ── did-you-mean suggestions ────────────────────────────────────────────────────────────────
describe('diagnostic suggestions', () => {
  test('unknown variable suggests the closest local name', () => {
    const errs = compileErrors('fn main() { let count = 0\n coutn = 1 }\n')
    hasError(errs, "unknown variable 'coutn' (declare it with let); did you mean 'count'?")
  })

  test('unknown function suggests a close declared or builtin name', () => {
    hasError(compileErrors('fn helper() -> i32 { 1 }\nfn main() { let a = helpr() }\n'), "unknown function 'helpr'; did you mean 'helper'?")
    hasError(compileErrors('fn main() { print(tostr(1)) }\n'), "unknown function 'tostr'; did you mean 'to_str'?")
  })

  test('unknown type suggests a close declared type', () => {
    hasError(compileErrors('struct Point { x: i32 }\nfn f(p: Ponit) { }\n'), "unknown type 'Ponit'; did you mean 'Point'?")
  })

  test('unknown struct field suggests a close field name', () => {
    hasError(compileErrors('struct P { count: i32 }\nfn main() { let p = P { count: 1 }\n let a = p.cuont }\n'), "struct 'P' has no field 'cuont'; did you mean 'count'?")
    hasError(compileErrors('struct P { count: i32 }\nfn main() { let p = P { cuont: 1 } }\n'), "struct 'P' has no field 'cuont'; did you mean 'count'?")
  })

  test('no suggestion is added when nothing is close', () => {
    const errs = compileErrors('fn main() { let a = zzzzzzzz }\n')
    hasError(errs, "unknown variable 'zzzzzzzz'")
    assert.ok(errs.every((e) => !e.includes('did you mean')))
  })
})

// ── machine-readable CLI output ─────────────────────────────────────────────────────────────
describe('CLI --json diagnostics', () => {
  const cli = (args) => spawnSync(process.execPath, ['src/cli.js', ...args], { cwd: ROOT, encoding: 'utf8' })

  test('version --json', () => {
    const r = cli(['version', '--json'])
    assert.equal(r.status, 0)
    assert.equal(JSON.parse(r.stdout).version, JSON.parse(r.stdout).version)
    assert.equal(JSON.parse(r.stdout).ok, true)
  })

  test('check --json reports ok with no errors', () => {
    const r = cli(['check', 'examples/hello.romeo', '--json'])
    assert.equal(r.status, 0)
    const j = JSON.parse(r.stdout)
    assert.equal(j.ok, true)
    assert.deepEqual(j.errors, [])
  })

  test('check --json reports structured errors with line and column', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-json-'))
    try {
      const file = join(dir, 'bad.romeo')
      writeFileSync(file, 'fn main() {\n  let x = nope\n}\n')
      const r = cli(['check', file, '--json'])
      assert.equal(r.status, 1)
      const j = JSON.parse(r.stdout)
      assert.equal(j.ok, false)
      assert.equal(j.errors.length, 1)
      assert.equal(j.errors[0].line, 2)
      assert.equal(j.errors[0].col, 11)
      assert.match(j.errors[0].message, /unknown variable 'nope'/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('build --json reports the output path and byte size', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-json-'))
    try {
      const out = join(dir, 'hello.wasm')
      const r = cli(['build', 'examples/hello.romeo', '-o', out, '--json'])
      assert.equal(r.status, 0, r.stderr)
      const j = JSON.parse(r.stdout)
      assert.equal(j.ok, true)
      assert.equal(j.out, out)
      assert.equal(j.bytes, readFileSync(out).byteLength)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('run --json collects program output and keeps the function exit status on errors', () => {
    const ok = cli(['run', 'examples/fizzbuzz.romeo', '--json'])
    assert.equal(ok.status, 0)
    const j = JSON.parse(ok.stdout)
    assert.equal(j.ok, true)
    assert.equal(j.output[0], '1 -> 1')
    assert.equal(j.output[2], '3 -> Fizz')

    const dir = mkdtempSync(join(tmpdir(), 'romeo-json-'))
    try {
      const file = join(dir, 'trap.romeo')
      writeFileSync(file, 'fn main() needs { Stdio } {\n  print("before")\n  let a = [1, 2]\n  print(a[5])\n}\n')
      const bad = cli(['run', file, '--json'])
      assert.equal(bad.status, 1)
      const bj = JSON.parse(bad.stdout)
      assert.equal(bj.ok, false)
      assert.deepEqual(bj.output, ['before'])
      assert.match(bj.error.message, /index out of bounds/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
