// Romeo test suite: node --test test/
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { compile, VERSION } from '../src/index.js'
import { compileProject, hasUses } from '../src/project.js'
import { emitKernelC } from '../src/kernel-c.js'
import { run, formatErrors } from '../src/runner.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Golden output of examples/text.romeo (0.4).
const TEXT_EXAMPLE_OUTPUT = [
  'delta: 2 vowels, weight 4',
  'rhythm: 0 vowels, weight 9',
  'echo: 2 vowels, weight 2',
  'total weight = 15',
  '82',
  '6',
  'Romeo !',
  'true',
  'true',
  'true',
  '3',
  'true',
  'true',
  'adam',
  'mia',
  'zoe',
  '',
].join('\n')

function compileOk(source) {
  const result = compile(source)
  assert.equal(result.ok, true, result.ok ? '' : 'unexpected errors:\n' + formatErrors(result.errors))
  return result.wasm
}

async function runSource(source, options = {}) {
  const wasm = compileOk(source)
  const out = []
  await run(wasm, { print: (v) => out.push(v), ...options })
  return { out, wasm }
}

function compileErrors(source) {
  const result = compile(source)
  assert.equal(result.ok, false, `expected a compile error, but the program compiled`)
  return result.errors.map((e) => `${e.line}:${e.col} ${e.message}`)
}

// ── language basics ─────────────────────────────────────────────────────────────────────────
describe('basics', () => {
  test('hello world', async () => {
    const { out } = await runSource('fn main() needs { Stdio } { print("Hello, Romeo!") }')
    assert.deepEqual(out, ['Hello, Romeo!'])
  })

  test('arithmetic, precedence and wrapping', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(1 + 2 * 3)
        print((1 + 2) * 3)
        print(7 / 2)
        print(7 % 3)
        print(-5 + 3)
        print(2147483647 + 1)
        print(10 - 4 - 3)
        print(100 / 10 / 5)
      }`)
    assert.deepEqual(out, ['7', '9', '3', '1', '-2', '-2147483648', '3', '2'])
  })

  test('recursion and tail expressions', async () => {
    const { out } = await runSource(`
      fn fib(n: i32) -> i32 {
        if n < 2 { return n }
        fib(n - 1) + fib(n - 2)
      }
      fn main() needs { Stdio } {
        print(fib(15))
      }`)
    assert.deepEqual(out, ['610'])
  })

  test('while loops, mutation and early return', async () => {
    const { out } = await runSource(`
      fn sum_to(n: i32) -> i32 {
        let total = 0
        let i = 1
        while i <= n {
          total = total + i
          i = i + 1
        }
        return total
      }
      fn first_over(limit: i32) -> i32 {
        let i = 0
        while true {
          if i * i > limit { return i }
          i = i + 1
        }
        0
      }
      fn main() needs { Stdio } {
        print(sum_to(100))
        print(first_over(50))
      }`)
    assert.deepEqual(out, ['5050', '8'])
  })

  test('fizzbuzz with if-expressions', async () => {
    const { out } = await runSource(`
      fn label(n: i32) -> str {
        if n % 15 == 0 { "FizzBuzz" }
        else if n % 3 == 0 { "Fizz" }
        else if n % 5 == 0 { "Buzz" }
        else { to_str(n) }
      }
      fn main() needs { Stdio } {
        let n = 1
        while n <= 15 {
          print(label(n))
          n = n + 1
        }
      }`)
    assert.deepEqual(out, ['1', '2', 'Fizz', '4', 'Buzz', 'Fizz', '7', '8', 'Fizz', 'Buzz', '11', 'Fizz', '13', '14', 'FizzBuzz'])
  })

  test('if as a statement with no value', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let x = 3
        if x == 3 {
          print("yes")
        } else {
          print("no")
        }
        print("after")
      }`)
    assert.deepEqual(out, ['yes', 'after'])
  })

  test('block scoping: inner let shadows and does not leak', async () => {
    const wasm = compileOk(`
      fn main() needs { Stdio } {
        let x = 1
        if true {
          let x = 2
          print(x)
        }
        print(x)
      }`)
    const out = []
    await run(wasm, { print: (v) => out.push(v) })
    assert.deepEqual(out, ['2', '1'])
    assert.ok(compileErrors(`fn main() { if true { let y = 1 } print(y) }`).some((e) => e.includes("unknown variable 'y'")))
  })

  test('functions with no return value', async () => {
    const { out } = await runSource(`
      fn greet(name: str) needs { Stdio } {
        print("hi " + name)
      }
      fn main() needs { Stdio } {
        greet("Romeo")
        greet("Juliet")
      }`)
    assert.deepEqual(out, ['hi Romeo', 'hi Juliet'])
  })
})

describe('booleans and logic', () => {
  test('comparison, equality, and/or/not', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(1 < 2)
        print(2 <= 2)
        print(3 > 4)
        print(3 >= 3)
        print(1 == 1)
        print(1 != 1)
        print(true && false)
        print(true || false)
        print(!true)
        print(!(3 < 2) && (2 + 2 == 4))
      }`)
    assert.deepEqual(out, ['true', 'true', 'false', 'true', 'true', 'false', 'false', 'true', 'false', 'true'])
  })

  test('&& and || short-circuit', async () => {
    // If these did not short-circuit, the divide-by-zero would trap.
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(false && (1 / 0 == 0))
        print(true || (1 / 0 == 0))
        print(true && 1 == 1)
        print(false || 2 == 2)
      }`)
    assert.deepEqual(out, ['false', 'true', 'true', 'true'])
  })

  test('bool equality', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(true == true)
        print(true == false)
        print(false != true)
      }`)
    assert.deepEqual(out, ['true', 'false', 'true'])
  })
})

describe('floating point', () => {
  test('f64 arithmetic and comparisons', async () => {
    const { out } = await runSource(`
      fn average(a: f64, b: f64) -> f64 { (a + b) / 2.0 }
      fn main() needs { Stdio } {
        print(average(1.5, 2.25))
        print(1.5 * 2.0)
        print(7.5 - 2.5)
        print(9.0 / 2.0)
        print(-3.5)
        print(1.5 < 2.25)
        print(2.5 == 2.5)
        print(2.5 != 2.5)
      }`)
    assert.deepEqual(out, ['1.875', '3', '5', '4.5', '-3.5', 'true', 'true', 'false'])
  })

  test('mixed int and float is a type error (no silent coercion)', () => {
    const errs = compileErrors('fn main() { let x = 1 + 2.0 }')
    assert.ok(errs.some((e) => e.includes("operator '+' expects two i32, two f64 or two str, found i32 and f64")), errs.join('\n'))
  })

  test('f64 modulo is rejected', () => {
    const errs = compileErrors('fn main() { let x = 5.0 % 2.0 }')
    assert.ok(errs.some((e) => e.includes("operator '%' expects two i32 operands")), errs.join('\n'))
  })

  test('integer literal assigned to f64 is rejected', () => {
    const errs = compileErrors('fn main() { let x: f64 = 1 }')
    assert.ok(errs.some((e) => e.includes("declared f64 but its value has type i32")), errs.join('\n'))
  })
})

describe('strings and builtins', () => {
  test('concat, equality, length', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let a = "Romeo"
        let b = "Juliet"
        print(a + " and " + b)
        print(a == "Romeo")
        print(a != b)
        print("abc" == "abc")
        print("abc" == "abd")
        print(("ab" + "c") == "abc")
        print(len(a))
        print(len(""))
        print(len(a + b))
      }`)
    assert.deepEqual(out, ['Romeo and Juliet', 'true', 'true', 'true', 'false', 'true', '5', '0', '11'])
  })

  test('escape sequences and unicode', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print("a\\tb")
        print("line1\\nline2")
        print("quote \\" backslash \\\\")
        print(len("héllo"))
        print("héllo" == "héllo")
      }`)
    assert.deepEqual(out, ['a\tb', 'line1\nline2', 'quote " backslash \\', '6', 'true'])
  })

  test('to_str for every printable type', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print("i=" + to_str(42) + " f=" + to_str(2.5) + " b=" + to_str(true) + " s=" + to_str("ok"))
      }`)
    assert.deepEqual(out, ['i=42 f=2.5 b=true s=ok'])
  })

  test('print without an effect is rejected', () => {
    const errs = compileErrors('fn main() { print("x") }')
    assert.ok(errs.some((e) => e.includes("uses effect 'Stdio' (via 'print')") && e.includes('add needs { Stdio }')), errs.join('\n'))
  })

  test('effects propagate through user functions', () => {
    const errs = compileErrors(`
      fn greet() needs { Stdio } { print("hi") }
      fn main() { greet() }`)
    assert.ok(errs.some((e) => e.includes("uses effect 'Stdio' (via 'greet')")), errs.join('\n'))
    // and are accepted when declared in between
    assert.doesNotThrow(() => compileOk(`
      fn greet() needs { Stdio } { print("hi") }
      fn run_greet() needs { Stdio } { greet() }
      fn main() needs { Stdio } { run_greet() }`))
  })

  test('to_str and len need no effects', () => {
    assert.doesNotThrow(() => compileOk(`
      fn main() {
        let a = to_str(1)
        let b = len(a)
        let c = a + to_str(b)
      }`))
  })
})

// ── diagnostics ─────────────────────────────────────────────────────────────────────────────
describe('compile errors', () => {
  test('positions are reported as line:col', () => {
    const errs = compileErrors('fn main() {\n  let x = 1\n  y = 2\n}')
    assert.equal(errs.length, 1)
    assert.match(errs[0], /^3:3 unknown variable 'y'/)
  })

  test('unknown function', () => {
    const errs = compileErrors('fn main() { nope(1) }')
    assert.ok(errs.some((e) => e.includes("unknown function 'nope'")))
  })

  test('wrong argument count', () => {
    const errs = compileErrors('fn add(a: i32, b: i32) -> i32 { a + b }\nfn main() { let x = add(1) }')
    assert.ok(errs.some((e) => e.includes("fn 'add' expects 2 arguments, found 1")), errs.join('\n'))
  })

  test('wrong argument type', () => {
    const errs = compileErrors('fn twice(x: i32) -> i32 { x * 2 }\nfn main() { let y = twice("hi") }')
    assert.ok(errs.some((e) => e.includes("argument 1 of 'twice' must be i32, found str")), errs.join('\n'))
  })

  test('assigning the wrong type', () => {
    const errs = compileErrors('fn main() { let x = 1\n x = true }')
    assert.ok(errs.some((e) => e.includes("cannot assign bool to 'x' of type i32")), errs.join('\n'))
  })

  test('return type mismatch', () => {
    const errs = compileErrors('fn f() -> i32 { "no" }\nfn main() { let x = f() }')
    assert.ok(errs.some((e) => e.includes("fn 'f' returns i32, but its body has type str")), errs.join('\n'))
  })

  test('missing return value', () => {
    const errs = compileErrors('fn f() -> i32 { return }\nfn main() { let x = f() }')
    assert.ok(errs.some((e) => e.includes("must return i32; 'return' needs a value")), errs.join('\n'))
  })

  test('value returned from a void function', () => {
    const errs = compileErrors('fn main() { return 1 }')
    assert.ok(errs.some((e) => e.includes('returns nothing; remove the value')), errs.join('\n'))
  })

  test('non-void function with no value', () => {
    const errs = compileErrors('fn f() -> i32 { }\nfn main() { let x = f() }')
    assert.ok(errs.some((e) => e.includes("fn 'f' must return i32, but its body produces no value")), errs.join('\n'))
  })

  test('void function whose body produces a value', () => {
    const errs = compileErrors('fn main() { 1 + 2 }')
    assert.ok(errs.some((e) => e.includes("fn 'main' returns nothing, but its body produces i32")), errs.join('\n'))
  })

  test('if branches with different types', () => {
    const errs = compileErrors('fn main() { let x = if true { 1 } else { false } }')
    assert.ok(errs.some((e) => e.includes('if branches have different types: i32 and bool')), errs.join('\n'))
  })

  test('if with one branch producing a value', () => {
    const errs = compileErrors('fn main() { let x = if true { 1 } }')
    assert.ok(errs.some((e) => e.includes('if branches must both produce a value')), errs.join('\n'))
  })

  test('non-bool conditions', () => {
    let errs = compileErrors('fn main() { if 1 { } }')
    assert.ok(errs.some((e) => e.includes('if condition must be bool, found i32')), errs.join('\n'))
    errs = compileErrors('fn main() { while "x" { } }')
    assert.ok(errs.some((e) => e.includes('while condition must be bool, found str')), errs.join('\n'))
  })

  test('unknown effect', () => {
    const errs = compileErrors('fn f() needs { Network } { }\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("unknown effect 'Network' (known effects: Stdio, Host, Kernel, Task)")), errs.join('\n'))
  })

  test('duplicate function and builtin redefinition', () => {
    let errs = compileErrors('fn f() { }\nfn f() { }\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("duplicate function 'f'")), errs.join('\n'))
    errs = compileErrors('fn print(x: i32) { }\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'print' is a builtin and cannot be redefined")), errs.join('\n'))
    errs = compileErrors('fn len(x: str) -> i32 { 0 }\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'len' is a builtin")), errs.join('\n'))
  })

  test('duplicate parameter', () => {
    const errs = compileErrors('fn f(a: i32, a: i32) -> i32 { a }\nfn main() { let x = f(1, 2) }')
    assert.ok(errs.some((e) => e.includes("duplicate parameter 'a'")), errs.join('\n'))
  })

  test('binding or assigning void', () => {
    let errs = compileErrors('fn main() needs { Stdio } { let x = print(1) }')
    assert.ok(errs.some((e) => e.includes("cannot bind 'x' to a void expression")), errs.join('\n'))
  })

  test('calling a function with a void result in an expression', () => {
    const errs = compileErrors('fn f() { }\nfn main() { let x = 1 + f() }')
    assert.ok(errs.length > 0)
  })

  test('modulo on f64 via a variable', () => {
    const errs = compileErrors('fn main() { let a = 5.5\n let b = a % 2.0 }')
    assert.ok(errs.some((e) => e.includes("operator '%' expects two i32 operands, found f64 and f64")), errs.join('\n'))
  })
})

describe('syntax errors', () => {
  test('missing closing brace', () => {
    const errs = compileErrors('fn main() {\n  print("x")\n')
    assert.ok(errs.some((e) => e.includes("unterminated block")), errs.join('\n'))
  })

  test('unterminated string', () => {
    const errs = compileErrors('fn main() { let s = "abc }')
    assert.ok(errs.some((e) => e.includes('unterminated string literal')), errs.join('\n'))
  })

  test('unknown escape', () => {
    const errs = compileErrors('fn main() { let s = "a\\qb" }')
    assert.ok(errs.some((e) => e.includes("unknown escape sequence '\\q'")), errs.join('\n'))
  })

  test('unexpected character', () => {
    const errs = compileErrors('fn main() { let x = 1 @ 2 }')
    assert.ok(errs.some((e) => e.includes("unexpected character '@'")), errs.join('\n'))
  })

  test('top-level statement that is not a function', () => {
    const errs = compileErrors('let x = 1')
    assert.ok(errs.some((e) => e.includes("expected 'fn', 'const', 'struct', 'enum', 'trait' or 'impl' at the top level")), errs.join('\n'))
  })

  test('missing expression', () => {
    const errs = compileErrors('fn main() { let x = }')
    assert.ok(errs.some((e) => e.includes('expected an expression')), errs.join('\n'))
  })

  test('bare value as a non-final statement', () => {
    const errs = compileErrors('fn main() {\n  1 + 2\n  let x = 1\n}')
    assert.ok(errs.some((e) => e.includes('only a call, if or match can be a statement here')), errs.join('\n'))
  })

  test('integer out of i32 range', () => {
    const errs = compileErrors('fn main() { let x = 99999999999 }')
    assert.ok(errs.some((e) => e.includes('integer literal out of i32 range')), errs.join('\n'))
  })
})

// ── runtime ─────────────────────────────────────────────────────────────────────────────────
describe('runtime', () => {
  test('integer divide by zero traps', async () => {
    const wasm = compileOk('fn main() needs { Stdio } { let x = 1 / 0 \n print(x) }')
    await assert.rejects(run(wasm, { print: () => {} }), (e) => e instanceof WebAssembly.RuntimeError)
  })

  test('integer modulo by zero traps', async () => {
    const wasm = compileOk('fn main() needs { Stdio } { let x = 5 % 0 \n print(x) }')
    await assert.rejects(run(wasm, { print: () => {} }), (e) => e instanceof WebAssembly.RuntimeError)
  })

  test('float divide by zero gives infinity (IEEE 754), no trap', async () => {
    const { out } = await runSource('fn main() needs { Stdio } { print(1.0 / 0.0) }')
    assert.deepEqual(out, ['Infinity'])
  })

  test('trap leaves earlier output intact', async () => {
    const wasm = compileOk('fn main() needs { Stdio } { print("before")\n let x = 1 / 0\n print(x) }')
    const out = []
    await assert.rejects(run(wasm, { print: (v) => out.push(v) }))
    assert.deepEqual(out, ['before'])
  })

  test('missing entry function gives a helpful error', async () => {
    const wasm = compileOk('fn helper() -> i32 { 1 }')
    await assert.rejects(run(wasm), /no function named 'main' to run \(exported: helper\)/)
  })

  test('entry point can be changed', async () => {
    const wasm = compileOk(`
      fn other() needs { Stdio } { print("other") }
      fn main() needs { Stdio } { print("main") }`)
    const out = []
    await run(wasm, { entry: 'other', print: (v) => out.push(v) })
    assert.deepEqual(out, ['other'])
  })

  test('large string concatenation allocates and grows memory', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "x"
        let i = 0
        while i < 12 {
          s = s + s
          i = i + 1
        }
        print(len(s))
        print(s == s)
        print(len(s + "!"))
      }`)
    assert.deepEqual(out, ['4096', 'true', '4097'])
  })

  test('functions are exported under their Romeo names', async () => {
    const wasm = compileOk('fn add(a: i32, b: i32) -> i32 { a + b }\nfn main() needs { Stdio } { print(add(2, 3)) }')
    assert.equal(WebAssembly.validate(wasm), true)
    const { instance } = await WebAssembly.instantiate(wasm, {
      env: {
        print_i32() {}, print_f64() {}, print_bool() {}, print_str() {},
        i32_to_str() { return 0 }, f64_to_str() { return 0 }, bool_to_str() { return 0 },
        out_of_bounds() {},
        str_cmp() { return 0 }, str_contains() { return 0 }, str_starts_with() { return 0 },
        str_ends_with() { return 0 }, str_index_of() { return 0 }, str_slice() { return 0 },
        host_call() { return 0 },
      },
    })
    assert.equal(instance.exports.add(20, 22), 42)
  })
})

// ── examples, wasm output, CLI ──────────────────────────────────────────────────────────────
describe('examples', () => {
  const expected = {
    hello: 'Hello, Romeo!\n',
    fib: '0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n',
    primes: '2\n3\n5\n7\n11\n13\n17\n19\n23\n29\n31\n37\n41\n43\n47\ncount = 15\n',
    collatz: 'longest chain under 30: n = 27, steps = 111\n',
    floats: 'average = 1.875\nproduct = 3.375\nabs(-7.5) = 7.5\nx < y: true\nhalf = 0.5\n2.5\n',
    gcd: '21\n6\n42\n',
    arrays: 'sum = 75\nreversed: 10, 18, ..., 12\nzeros length = 4\n',
    squares: 'sum of odd squares 1..10 = 165\n*\n**\n***\n****\n*****\nfirst power of two over 100 = 128\n',
    shapes: 'circle area = 12.56636\nbox area = 15\nbox is box 5x3\nrect origin x = 1\nafter changing rect.height to 4.0, box area = 20\ndot is dot\n',
    text: TEXT_EXAMPLE_OUTPUT,
  }

  for (const [name, want] of Object.entries(expected)) {
    test(`examples/${name}.romeo`, async () => {
      const source = readFileSync(join(ROOT, 'examples', `${name}.romeo`), 'utf8')
      const { out } = await runSource(source)
      assert.equal(out.join('\n') + '\n', want)
    })
  }

  test('examples/fizzbuzz.romeo', async () => {
    const source = readFileSync(join(ROOT, 'examples', 'fizzbuzz.romeo'), 'utf8')
    const { out } = await runSource(source)
    assert.equal(out.length, 15)
    assert.equal(out[2], '3 -> Fizz')
    assert.equal(out[4], '5 -> Buzz')
    assert.equal(out[14], '15 -> FizzBuzz')
  })

  test('examples/strings.romeo', async () => {
    const source = readFileSync(join(ROOT, 'examples', 'strings.romeo'), 'utf8')
    const { out } = await runSource(source)
    assert.equal(out[0], 'Hello, Romeo!')
    assert.equal(out[1], 'length of msg = 13')
    assert.equal(out[2], 'two plus two: 4')
    assert.equal(out[3], 'same? true')
    assert.equal(out[7], 'empty length = 0')
  })

  test('every example compiles and every example .wasm is valid', () => {
    const files = readdirSync(join(ROOT, 'examples')).filter((f) => f.endsWith('.romeo'))
    assert.ok(files.length >= 15)
    for (const file of files) {
      const path = join(ROOT, 'examples', file)
      const source = readFileSync(path, 'utf8')
      if (file === 'romeo_os.romeo') {
        assert.ok(emitKernelC(source).includes('rf_main'), file)
        continue
      }
      const result = hasUses(source) ? compileProject(path) : compile(source)
      assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'))
      const wasm = result.wasm
      assert.equal(WebAssembly.validate(wasm), true, file)
      assert.deepEqual([...wasm.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d], file)
    }
  })

  test('wasm output is compact', () => {
    const fib = compileOk(readFileSync(join(ROOT, 'examples', 'fib.romeo'), 'utf8'))
    const hello = compileOk(readFileSync(join(ROOT, 'examples', 'hello.romeo'), 'utf8'))
    assert.ok(fib.byteLength < 1024, `fib.wasm is ${fib.byteLength} bytes`)
    assert.ok(hello.byteLength < 1024, `hello.wasm is ${hello.byteLength} bytes`)
  })
})

describe('compiler API', () => {
  test('compile returns errors instead of throwing', () => {
    const result = compile('fn main( { }')
    assert.equal(result.ok, false)
    assert.equal(result.wasm, null)
    assert.ok(result.errors[0] instanceof Error)
    assert.ok(result.errors[0].line >= 1)
  })

  test('version is exported', () => {
    assert.match(VERSION, /^\d+\.\d+\.\d+$/)
  })

  test('empty program compiles to valid wasm without main', () => {
    const wasm = compileOk('')
    assert.equal(WebAssembly.validate(wasm), true)
  })
})

describe('CLI', () => {
  const cli = (args, cwd = ROOT) => spawnSync(process.execPath, ['src/cli.js', ...args], { cwd, encoding: 'utf8' })

  test('version', () => {
    const r = cli(['version'])
    assert.equal(r.status, 0)
    assert.equal(r.stdout.trim(), `romeo ${VERSION}`)
  })

  test('run prints program output', () => {
    const r = cli(['run', 'examples/hello.romeo'])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, 'Hello, Romeo!\n')
  })

  test('run --fn picks another entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-'))
    try {
      const file = join(dir, 'entry.romeo')
      // write via a small program to avoid extra imports
      const source = [
        'fn other() needs { Stdio } { print("from other") }',
        'fn main() needs { Stdio } { print("from main") }',
        '',
      ].join('\n')
      writeFile(file, source)
      const r = cli(['run', file, '--fn', 'other'])
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stdout, 'from other\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('check succeeds on a good file', () => {
    const r = cli(['check', 'examples/primes.romeo'])
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /ok: examples\/primes\.romeo type-checks/)
  })

  test('build writes a runnable .wasm', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-'))
    try {
      const out = join(dir, 'hello.wasm')
      const r = cli(['build', 'examples/hello.romeo', '-o', out])
      assert.equal(r.status, 0, r.stderr)
      assert.match(r.stdout, /ok: built hello\.wasm \(\d+ bytes\)/)
      assert.ok(existsSync(out))
      assert.equal(WebAssembly.validate(readFileSync(out)), true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('compile errors exit 1 with line:col on stderr', () => {
    const r = cli(['run', 'examples/hello.romeo'], ROOT)
    assert.equal(r.status, 0)
    const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-'))
    try {
      const file = join(dir, 'bad.romeo')
      writeFile(file, 'fn main() { print("no effect") }\n')
      const bad = cli(['run', file])
      assert.equal(bad.status, 1)
      assert.match(bad.stderr, /^1:13: fn 'main' uses effect 'Stdio'/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('runtime traps exit 1 with a clear message', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-'))
    try {
      const file = join(dir, 'trap.romeo')
      writeFile(file, 'fn main() needs { Stdio } { print(1 / 0) }\n')
      const r = cli(['run', file])
      assert.equal(r.status, 1)
      assert.match(r.stderr, /runtime trap/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('missing file and unknown command fail cleanly', () => {
    let r = cli(['run', 'nope.romeo'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /cannot read 'nope\.romeo'/)
    r = cli(['frobnicate', 'examples/hello.romeo'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /unknown command 'frobnicate'/)
    r = cli([])
    assert.equal(r.status, 0)
    assert.match(r.stdout, /usage: romeo/)
  })
})

function writeFile(path, text) { writeFileSync(path, text) }

// ── 0.2: constants ──────────────────────────────────────────────────────────────────────────
describe('constants', () => {
  test('integer, float, bool and string constants fold at compile time', async () => {
    const { out } = await runSource(`
      const N = 5
      const M: i32 = N * 2 + 1
      const PI = 1.5 * 2.0
      const GREET = "ab" + "cd"
      const DEBUG = true
      const SIZE: f64 = 3.0
      fn main() needs { Stdio } {
        print(N)
        print(M)
        print(PI)
        print(GREET)
        print(len(GREET))
        print(DEBUG)
        print(SIZE + 0.5)
      }`)
    assert.deepEqual(out, ['5', '11', '3', 'abcd', '4', 'true', '3.5'])
  })

  test('constant references fold into literals, so runtime and compile-time results agree', async () => {
    const { out } = await runSource(`
      const A = 7 * 3 + 5 % 4
      const B = 100 / 7 - 10
      const F = 10.0 / 4.0 - 1.5
      const S = "ro" + "meo"
      const C = (2 == 2) && (3 < 4)
      fn main() needs { Stdio } {
        let a = 7 * 3 + 5 % 4
        let b = 100 / 7 - 10
        let f = 10.0 / 4.0 - 1.5
        let s = "ro" + "meo"
        let c = (2 == 2) && (3 < 4)
        print(A == a)
        print(B == b)
        print(F == f)
        print(S == s)
        print(C == c)
        print(A)
        print(B)
        print(F)
        print(S)
        print(C)
      }`)
    assert.deepEqual(out, ['true', 'true', 'true', 'true', 'true', '22', '4', '1', 'romeo', 'true'])
  })

  test('constants wrap at 32 bits when folded', async () => {
    const { out } = await runSource(`
      const MAX = 2147483647
      const MIN = -2147483648
      const WRAP = MAX + 1
      const ADDED = MAX + MAX
      const MIN_DIV_2 = MIN / 2
      const NEG_MIN = -MIN
      fn main() needs { Stdio } {
        print(MAX)
        print(MIN)
        print(WRAP)
        print(ADDED)
        print(MIN_DIV_2)
        print(NEG_MIN)
      }`)
    assert.deepEqual(out, ['2147483647', '-2147483648', '-2147483648', '-2', '-1073741824', '-2147483648'])
  })

  test('constants work as array lengths, repeat counts and for bounds', async () => {
    const { out } = await runSource(`
      const N = 3
      fn main() needs { Stdio } {
        let a: [i32; N] = [10, 20, 30]
        let b = [7; N]
        let sum = 0
        for i in 0..N { sum += a[i] + b[i] }
        print(sum)
        print(len(a))
        print(len(b))
      }`)
    assert.deepEqual(out, ['81', '3', '3'])
  })

  test('len of a string constant is allowed in a constant expression', async () => {
    const { out } = await runSource('const S = "hello"\nconst N = len(S) + 1\nfn main() needs { Stdio } { print(N) }')
    assert.deepEqual(out, ['6'])
  })

  test('casts fold in constant expressions', async () => {
    const { out } = await runSource(`
      const X = 3
      const Y = X as f64
      const Z = 7.9 as i32
      const W = -2.9 as f64 as i32
      const SAT = 3000000000.0 as i32
      const NAN = (0.0 / 0.0) as i32
      const B = true as bool
      const S = "x" as str
      fn main() needs { Stdio } {
        print(Y / 2.0)
        print(Z)
        print(W)
        print(SAT)
        print(NAN)
        print(B)
        print(S)
      }`)
    assert.deepEqual(out, ['1.5', '7', '-2', '2147483647', '0', 'true', 'x'])
  })

  test('const type annotation mismatch is rejected', () => {
    const errs = compileErrors('const N: i32 = 1.5\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("const 'N' is declared i32 but its value has type f64")), errs.join('\n'))
  })

  test('a constant cannot refer to itself or to a later constant', () => {
    const errs = compileErrors('const A = B + 1\nconst B = 2\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'B' is not a constant (consts can only use literals and constants declared earlier)")), errs.join('\n'))
  })

  test('function calls and to_str are not allowed in constant expressions', () => {
    let errs = compileErrors('fn f() -> i32 { 1 }\nconst A = f()\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("calls are not allowed in constant expressions (only 'len' on a string constant is)")), errs.join('\n'))
    errs = compileErrors('const S = to_str(1)\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'to_str' cannot be used in a constant expression (its formatting belongs to the host)")), errs.join('\n'))
  })

  test('len in a constant only accepts strings', () => {
    const errs = compileErrors('const N = len(123)\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('len expects str, found i32')), errs.join('\n'))
  })

  test('division and remainder by zero fail at compile time in constants', () => {
    let errs = compileErrors('const X = 1 / 0\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('division by zero in constant expression')), errs.join('\n'))
    errs = compileErrors('const X = 1 % 0\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('remainder by zero in constant expression')), errs.join('\n'))
  })

  test('INT_MIN / -1 overflows at compile time in constants', () => {
    const errs = compileErrors('const X = -2147483648 / -1\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('integer overflow in constant expression (-2147483648 / -1)')), errs.join('\n'))
  })

  test('invalid constant casts are rejected', () => {
    let errs = compileErrors('const X = 1 as bool\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('cannot cast i32 to bool (allowed: i32 <-> f64)')), errs.join('\n'))
    errs = compileErrors('const X = "a" as i32\nfn main() { }')
    assert.ok(errs.some((e) => e.includes('cannot cast str to i32 (allowed: i32 <-> f64)')), errs.join('\n'))
  })

  test('bad operators and expressions in constants are rejected', () => {
    // 0.4: str < str is valid (byte order), so use a mixed pair instead.
    let errs = compileErrors('const X = "a" < 1\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("operator '<' expects two i32, two f64 or two str operands, found str and i32")), errs.join('\n'))
    errs = compileErrors('const X = !1\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'!' expects bool, found i32")), errs.join('\n'))
    errs = compileErrors('fn main() { }\nconst X = if true { 1 } else { 2 }')
    assert.ok(errs.some((e) => e.includes('this expression is not allowed in a constant expression')), errs.join('\n'))
  })

  test('array lengths from constants are validated', () => {
    let errs = compileErrors('const N = 0 - 1\nfn main() { let a: [i32; N] = [1] }')
    assert.ok(errs.some((e) => e.includes('array length cannot be negative (-1)')), errs.join('\n'))
    errs = compileErrors('const N = 1.5\nfn main() { let a: [i32; N] = [1] }')
    assert.ok(errs.some((e) => e.includes("array length 'N' must be an i32 constant, found f64")), errs.join('\n'))
    errs = compileErrors('fn main() { let a: [i32; NOPE] = [1] }')
    assert.ok(errs.some((e) => e.includes("unknown constant 'NOPE' used as an array length")), errs.join('\n'))
  })

  test('const declarations are only allowed at the top level', () => {
    const errs = compileErrors('fn main() { const X = 1 }')
    assert.ok(errs.some((e) => e.includes('const declarations are only allowed at the top level')), errs.join('\n'))
  })

  test('duplicate constants, builtin names and function name clashes are rejected', () => {
    let errs = compileErrors('const X = 1\nconst X = 2\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("duplicate constant 'X'")), errs.join('\n'))
    errs = compileErrors('const print = 1\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'print' is a builtin and cannot be redefined")), errs.join('\n'))
    errs = compileErrors('const f = 1\nfn f() { }\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'f' is already declared as a constant")), errs.join('\n'))
    errs = compileErrors('fn f() { }\nconst f = 1\nfn main() { }')
    assert.ok(errs.some((e) => e.includes("'f' is already declared as a constant")), errs.join('\n'))
  })

  test('constants are not variables and cannot be assigned', () => {
    const errs = compileErrors('const X = 1\nfn main() { X = 2 }')
    assert.ok(errs.some((e) => e.includes("unknown variable 'X' (declare it with let)")), errs.join('\n'))
  })

  test('negative INT_MIN is only accepted as a negated literal', () => {
    let errs = compileErrors('fn main() { let x = 2147483648 }')
    assert.ok(errs.some((e) => e.includes('integer literal out of i32 range: 2147483648')), errs.join('\n'))
    errs = compileErrors('fn main() { let x = 2147483648 as f64 }')
    assert.ok(errs.some((e) => e.includes('integer literal out of i32 range: 2147483648')), errs.join('\n'))
    errs = compileErrors('fn main() { let x = 2147483649 }')
    assert.ok(errs.some((e) => e.includes('integer literal out of i32 range: 2147483649')), errs.join('\n'))
  })
})

// ── 0.2: arrays ─────────────────────────────────────────────────────────────────────────────
describe('arrays', () => {
  test('array literals hold i32, f64, bool, str and nested arrays', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let ints = [1, 2, 3]
        let floats: [f64; 3] = [1.5, 2.0, 3.25]
        let bools = [true, false, true]
        let strings = ["a", "b"]
        let rows: [[i32; 2]; 2] = [[1, 2], [3, 4]]
        print(ints[0] + ints[2])
        print(floats[0] + floats[2])
        print(bools[1])
        print(strings[0] + strings[1])
        print(rows[1][0] + rows[0][1])
        print(len(ints))
        print(len(rows[0]))
      }`)
    assert.deepEqual(out, ['4', '4.75', 'false', 'ab', '5', '3', '2'])
  })

  test('array repeat evaluates the value once and fills every slot', async () => {
    const { out } = await runSource(`
      fn side(n: i32) -> i32 needs { Stdio } {
        print("eval")
        n
      }
      fn main() needs { Stdio } {
        let a = [side(5); 4]
        print(a[0] + a[1] + a[2] + a[3])
        let z = [0; 0]
        print(len(z))
      }`)
    assert.deepEqual(out, ['eval', '20', '0'])
  })

  test('array elements can be assigned, including through loops', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let a = [1, 2, 3]
        a[1] = 20
        for i in 0..len(a) { a[i] = a[i] * 2 }
        print(a[0] + a[1] + a[2])
        let f: [f64; 2] = [0.5, 1.5]
        f[0] = 2.5
        print(f[0] + f[1])
        let b = [true, false]
        b[1] = true
        print(b[1])
        let s = ["x", "y"]
        s[0] = "a"
        print(s[0] + s[1])
        let rows = [[1, 2], [3, 4]]
        rows[1][0] = 30
        print(rows[1][0] + rows[0][1])
      }`)
    assert.deepEqual(out, ['48', '4', 'true', 'ay', '32'])
  })

  test('arrays are references: assignment and function calls alias the same slots', async () => {
    const { out } = await runSource(`
      fn bump(xs: [i32; 3]) {
        xs[0] = xs[0] + 1
      }
      fn main() needs { Stdio } {
        let a = [1, 2, 3]
        let b = a
        b[1] = 50
        print(a[1])
        bump(a)
        print(b[0])
        print(len(a))
      }`)
    assert.deepEqual(out, ['50', '2', '3'])
  })

  test('arrays can be returned from functions', async () => {
    const { out } = await runSource(`
      fn make() -> [i32; 3] { [7, 8, 9] }
      fn main() needs { Stdio } {
        let a = make()
        a[2] = 90
        print(make()[0] + make()[2])
        print(a[2])
        print(len(make()))
      }`)
    assert.deepEqual(out, ['16', '90', '3'])
  })

  test('large arrays grow memory on demand', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let a = [1; 20000]
        let s = 0
        for i in 0..len(a) { s += a[i] }
        print(s)
        a[19999] = 7
        print(a[19999])
        let big: [f64; 1000] = [2.5; 1000]
        print(big[999])
      }`)
    assert.deepEqual(out, ['20000', '7', '2.5'])
  })

  test('reading past the end reports the index and length, keeping earlier output', async () => {
    const wasm = compileOk('fn main() needs { Stdio } {\n let a = [1, 2, 3]\n print("before")\n print(a[3])\n}')
    const out = []
    await assert.rejects(run(wasm, { print: (v) => out.push(v) }), (e) => {
      assert.equal(e.message, 'index out of bounds: the length is 3 but the index is 3')
      return true
    })
    assert.deepEqual(out, ['before'])
  })

  test('negative indexes are caught at runtime', async () => {
    const wasm = compileOk('fn main() needs { Stdio } {\n let a = [1, 2, 3]\n let i = 0 - 1\n print(a[i])\n}')
    await assert.rejects(run(wasm, { print: () => {} }), /index out of bounds: the length is 3 but the index is -1/)
  })

  test('writing past the end is caught before memory is touched', async () => {
    const wasm = compileOk('fn main() needs { Stdio } {\n let a = [1, 2, 3]\n a[5] = 10\n print(a[0])\n}')
    await assert.rejects(run(wasm, { print: () => {} }), /index out of bounds: the length is 3 but the index is 5/)
  })

  test('index 0 of a zero-length array is out of bounds', async () => {
    const { out } = await runSource('fn main() needs { Stdio } { let a = [0; 0]\n print(len(a)) }')
    assert.deepEqual(out, ['0'])
    const wasm = compileOk('fn main() needs { Stdio } { let a = [0; 0]\n print(a[0]) }')
    await assert.rejects(run(wasm, { print: () => {} }), /index out of bounds: the length is 0 but the index is 0/)
  })

  test('out-of-bounds in the CLI exits 1 with a clear message', () => {
    const dir = mkdtempSync(join(tmpdir(), 'romeo-cli-'))
    try {
      const file = join(dir, 'oob.romeo')
      writeFile(file, 'fn main() needs { Stdio } {\n let a = [1, 2]\n print("ok")\n print(a[2])\n}\n')
      const r = spawnSync(process.execPath, ['src/cli.js', 'run', file], { cwd: ROOT, encoding: 'utf8' })
      assert.equal(r.status, 1)
      assert.equal(r.stdout, 'ok\n')
      assert.match(r.stderr, /index out of bounds: the length is 2 but the index is 2/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('array type mismatches are reported with readable type names', () => {
    let errs = compileErrors('fn main() { let a: [i32; 2] = [1, 2, 3] }')
    assert.ok(errs.some((e) => e.includes("let 'a' is declared [i32; 2] but its value has type [i32; 3]")), errs.join('\n'))
    errs = compileErrors('fn f(a: [i32; 2]) { }\nfn main() { f([1, 2, 3]) }')
    assert.ok(errs.some((e) => e.includes("argument 1 of 'f' must be [i32; 2], found [i32; 3]")), errs.join('\n'))
    errs = compileErrors('fn f() -> [i32; 2] { [1, 2, 3] }\nfn main() { let a = f() }')
    assert.ok(errs.some((e) => e.includes("fn 'f' returns [i32; 2], but its body has type [i32; 3]")), errs.join('\n'))
    errs = compileErrors('fn main() { let a = [1, 2.0] }')
    assert.ok(errs.some((e) => e.includes('array elements must all have the same type: expected i32, found f64')), errs.join('\n'))
  })

  test('array indexing type errors', () => {
    let errs = compileErrors('fn main() { let a = [1, 2]\n let x = a[1.0] }')
    assert.ok(errs.some((e) => e.includes('array index must be i32, found f64')), errs.join('\n'))
    // 0.4: strings are indexable (bytes), so check a bad string index and a non-indexable value.
    errs = compileErrors('fn main() { let s = "ab"\n let x = s[0.5] }')
    assert.ok(errs.some((e) => e.includes('string index must be i32, found f64')), errs.join('\n'))
    errs = compileErrors('fn main() { let x = 1\n let y = x[0] }')
    assert.ok(errs.some((e) => e.includes('cannot index a value of type i32 (only arrays and strings can be indexed)')), errs.join('\n'))
    errs = compileErrors('fn main() { let a = [1, 2]\n a[0] = true }')
    assert.ok(errs.some((e) => e.includes('cannot assign bool to an array element of type i32')), errs.join('\n'))
  })

  test('empty array literals are rejected with a hint', () => {
    const errs = compileErrors('fn main() { let a = [] }')
    assert.ok(errs.some((e) => e.includes('empty array literals ([]) are not supported; write at least one element, or use [value; count]')), errs.join('\n'))
  })

  test('arrays cannot be compared, printed or stringified yet', () => {
    let errs = compileErrors('fn main() { let a = [1, 2]\n let b = [1, 2]\n let c = a == b }')
    assert.ok(errs.some((e) => e.includes("operator '==' cannot compare arrays (element-wise equality is not implemented yet)")), errs.join('\n'))
    errs = compileErrors('fn main() { let a = [1, 2]\n let b = [1, 2]\n let c = a != b }')
    assert.ok(errs.some((e) => e.includes("operator '!=' cannot compare arrays")), errs.join('\n'))
    errs = compileErrors('fn main() needs { Stdio } { let a = [1, 2]\n print(a) }')
    assert.ok(errs.some((e) => e.includes('print expects i32, f64, bool or str, found [i32; 2]')), errs.join('\n'))
    errs = compileErrors('fn main() { let a = [1, 2]\n let s = to_str(a) }')
    assert.ok(errs.some((e) => e.includes('to_str expects i32, f64, bool or str, found [i32; 2]')), errs.join('\n'))
  })

  test('oversized arrays are rejected at compile time', () => {
    let errs = compileErrors('const N = 600000000\nfn main() { let a = [0.0; N] }')
    assert.ok(errs.some((e) => e.includes('array [f64; 600000000] is too large (it would need more than 2 GiB of memory)')), errs.join('\n'))
    errs = compileErrors('fn main() { let a: [i32; 600000000] = [1] }')
    assert.ok(errs.some((e) => e.includes('array type [i32; 600000000] is too large (it would need more than 2 GiB of memory)')), errs.join('\n'))
  })

  test('repeat counts must be i32 constants', () => {
    let errs = compileErrors('const N = 1.5\nfn main() { let a = [0; N] }')
    assert.ok(errs.some((e) => e.includes("repeat count 'N' must be an i32 constant, found f64")), errs.join('\n'))
    errs = compileErrors('fn main() { let a = [0; NOPE] }')
    assert.ok(errs.some((e) => e.includes("unknown constant 'NOPE' used as a repeat count")), errs.join('\n'))
  })

  test('compound assignment to an element is rejected with a hint', () => {
    const errs = compileErrors('fn main() { let a = [1]\n a[0] += 1 }')
    assert.ok(errs.some((e) => e.includes('compound assignment to an array element is not supported; write a[i] = a[i] + ... instead')), errs.join('\n'))
  })

  test('array arguments and returns require matching lengths', () => {
    const errs = compileErrors('fn first(a: [i32; 3]) -> i32 { a[0] }\nfn main() { let b = [1, 2]\n let x = first(b) }')
    assert.ok(errs.some((e) => e.includes("argument 1 of 'first' must be [i32; 3], found [i32; 2]")), errs.join('\n'))
  })
})

// ── 0.2: for loops, break and continue ──────────────────────────────────────────────────────
describe('for loops and break/continue', () => {
  test('exclusive and inclusive ranges', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        for i in 0..5 { print(i) }
        print("|")
        for i in 1..=3 { print(i) }
        print("|")
        for i in 5..5 { print("never") }
        for i in 5..=5 { print(i) }
        print("|")
        for i in 0 - 2..2 { print(i) }
      }`)
    assert.deepEqual(out, ['0', '1', '2', '3', '4', '|', '1', '2', '3', '|', '5', '|', '-2', '-1', '0', '1'])
  })

  test('range bounds are evaluated once, before the loop', async () => {
    const { out } = await runSource(`
      fn start() -> i32 needs { Stdio } { print("start")\n 1 }
      fn end() -> i32 needs { Stdio } { print("end")\n 4 }
      fn main() needs { Stdio } {
        for i in start()..end() { print(i) }
      }`)
    assert.deepEqual(out, ['start', 'end', '1', '2', '3'])
  })

  test('the loop variable is scoped to the loop and may shadow an outer variable', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let i = 100
        for i in 0..3 { print(i) }
        print(i)
      }`)
    assert.deepEqual(out, ['0', '1', '2', '100'])
  })

  test('the loop variable is not visible after the loop', () => {
    const errs = compileErrors('fn main() { for i in 0..2 { }\n print(i) }')
    assert.ok(errs.some((e) => e.includes("unknown variable 'i'")), errs.join('\n'))
  })

  test('break and continue in a for loop', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = 0
        for i in 0..10 {
          if i % 2 == 0 { continue }
          if i > 7 { break }
          s += i
        }
        print(s)
      }`)
    assert.deepEqual(out, ['16'])
  })

  test('continue runs the loop step (a for loop still terminates)', async () => {
    const { out } = await runSource('fn main() needs { Stdio } { for i in 0..6 { if i % 2 == 0 { continue }\n print(i) } }')
    assert.deepEqual(out, ['1', '3', '5'])
  })

  test('continue on the last iteration exits cleanly', async () => {
    const { out } = await runSource('fn main() needs { Stdio } { for i in 0..3 { if i == 2 { continue }\n print(i) }\n print("done") }')
    assert.deepEqual(out, ['0', '1', 'done'])
  })

  test('break and continue in a while loop', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let i = 0
        let s = 0
        while i < 20 {
          i += 1
          if i % 3 == 0 { continue }
          if i > 10 { break }
          s += i
        }
        print(s)
        print(i)
      }`)
    assert.deepEqual(out, ['37', '11'])
  })

  test('break and continue only affect the innermost loop', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        for i in 0..3 {
          for j in 0..3 {
            if j == 2 { break }
            if i == 1 { continue }
            print(i * 10 + j)
          }
        }
        print("|")
        for i in 0..3 {
          if i == 1 { continue }
          for j in 0..2 {
            if j == 1 { continue }
            print(i * 10 + j)
          }
        }
      }`)
    assert.deepEqual(out, ['0', '1', '20', '21', '|', '0', '20'])
  })

  test('return works from inside loops', async () => {
    const { out } = await runSource(`
      fn find(limit: i32) -> i32 {
        for i in 0..10 {
          if i * i > limit { return i }
        }
        -1
      }
      fn main() needs { Stdio } {
        print(find(50))
        print(find(1000))
      }`)
    assert.deepEqual(out, ['8', '-1'])
  })

  test('for loops over array indexes combine with arrays', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let a = [3, 1, 4, 1, 5]
        let largest = a[0]
        for i in 0..len(a) {
          if a[i] > largest { largest = a[i] }
        }
        print(largest)
      }`)
    assert.deepEqual(out, ['5'])
  })

  test('break and continue outside a loop are errors', () => {
    let errs = compileErrors('fn main() { break }')
    assert.ok(errs.some((e) => e.includes("'break' can only be used inside a while or for loop")), errs.join('\n'))
    errs = compileErrors('fn main() { continue }')
    assert.ok(errs.some((e) => e.includes("'continue' can only be used inside a while or for loop")), errs.join('\n'))
    errs = compileErrors('fn main() { while true { }\n break }')
    assert.ok(errs.some((e) => e.includes("'break' can only be used inside a while or for loop")), errs.join('\n'))
  })

  test('for bounds must be i32', () => {
    let errs = compileErrors('fn main() { for i in "a"..5 { } }')
    assert.ok(errs.some((e) => e.includes('for loop start must be i32, found str') || e.includes('expected an expression')), errs.join('\n'))
    errs = compileErrors('fn main() { for i in 0..5.0 { } }')
    assert.ok(errs.some((e) => e.includes('for loop end must be i32, found f64')), errs.join('\n'))
  })

  test('a for body must not produce a value', () => {
    const errs = compileErrors('fn main() { for i in 0..2 { i } }')
    assert.ok(errs.some((e) => e.includes('a for body must not produce a value (found i32)')), errs.join('\n'))
  })
})

// ── 0.2: casts ──────────────────────────────────────────────────────────────────────────────
describe('casts', () => {
  test('i32 to f64 widens and enables float arithmetic', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let x = 7
        print(x as f64 / 2.0)
        print((0 - 3) as f64)
        print((2147483647 as f64) > 2000000000.0)
      }`)
    assert.deepEqual(out, ['3.5', '-3', 'true'])
  })

  test('f64 to i32 truncates toward zero', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(2.9 as i32)
        print(0.5 as i32)
        print(-2.9 as i32)
        print(-0.5 as i32)
        print(3.0 as i32)
      }`)
    assert.deepEqual(out, ['2', '0', '-2', '0', '3'])
  })

  test('f64 to i32 saturates out-of-range values and NaN becomes 0', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(3000000000.0 as i32)
        print((-3000000000.0) as i32)
        print(2147483648.0 as i32)
        print((-2147483649.0) as i32)
        print((1.0 / 0.0) as i32)
        print((0.0 - 1.0 / 0.0) as i32)
        print((0.0 / 0.0) as i32)
      }`)
    assert.deepEqual(out, ['2147483647', '-2147483648', '2147483647', '-2147483648', '2147483647', '-2147483648', '0'])
  })

  test('scalar identity casts are allowed', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print((5 as i32) + 1)
        print(1.5 as f64)
        print(true as bool)
        print("hi" as str)
      }`)
    assert.deepEqual(out, ['6', '1.5', 'true', 'hi'])
  })

  test('casts chain and apply to the value they follow', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(7 as f64 as i32)
        print(((7 as f64) / 2.0) as i32)
        let x = 9
        print(x as f64 / 2.0)
      }`)
    assert.deepEqual(out, ['7', '3', '4.5'])
  })

  test('cast operand is evaluated once', async () => {
    const { out } = await runSource(`
      fn side() -> i32 needs { Stdio } { print("once")\n 3 }
      fn main() needs { Stdio } { print(side() as f64 + 0.5) }`)
    assert.deepEqual(out, ['once', '3.5'])
  })

  test('invalid casts are rejected', () => {
    const cases = [
      ['fn main() { let x = 1 as bool }', 'cannot cast i32 to bool (allowed: i32 <-> f64, or a scalar to itself)'],
      ['fn main() { let x = 1.0 as str }', 'cannot cast f64 to str (allowed: i32 <-> f64, or a scalar to itself)'],
      ['fn main() { let x = true as i32 }', 'cannot cast bool to i32 (allowed: i32 <-> f64, or a scalar to itself)'],
      ['fn main() { let s = "a"\n let x = s as f64 }', 'cannot cast str to f64 (allowed: i32 <-> f64, or a scalar to itself)'],
      ['fn main() { let a = [1, 2]\n let x = a as i32 }', 'cannot cast [i32; 2] to i32 (allowed: i32 <-> f64, or a scalar to itself)'],
    ]
    for (const [src, want] of cases) {
      const errs = compileErrors(src)
      assert.ok(errs.some((e) => e.includes(want)), `${src}\n${errs.join('\n')}`)
    }
  })
})

// ── 0.2: compound assignment ────────────────────────────────────────────────────────────────
describe('compound assignment', () => {
  test('integer compound operators', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let x = 10
        x += 5
        print(x)
        x -= 3
        print(x)
        x *= 4
        print(x)
        x /= 7
        print(x)
        x %= 5
        print(x)
      }`)
    assert.deepEqual(out, ['15', '12', '48', '6', '1'])
  })

  test('float compound operators (except %)', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let y = 1.5
        y += 0.5
        y *= 2.0
        y -= 1.0
        y /= 4.0
        print(y)
      }`)
    assert.deepEqual(out, ['0.75'])
  })

  test('string += concatenates', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "a"
        s += "b"
        s += "c" + "d"
        for i in 1..=3 { s += to_str(i) }
        print(s)
        print(len(s))
      }`)
    assert.deepEqual(out, ['abcd123', '7'])
  })

  test('integer compound assignment wraps like binary arithmetic', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let m = 2147483647
        m += 1
        print(m)
        let n = -2147483648
        n -= 1
        print(n)
      }`)
    assert.deepEqual(out, ['-2147483648', '2147483647'])
  })

  test('the right-hand side is evaluated exactly once', async () => {
    const { out } = await runSource(`
      fn rhs() -> i32 needs { Stdio } { print("rhs")\n 4 }
      fn main() needs { Stdio } {
        let x = 1
        x += rhs()
        print(x)
      }`)
    assert.deepEqual(out, ['rhs', '5'])
  })

  test('parameters and variables can be updated with compound assignment', async () => {
    const { out } = await runSource(`
      fn add_to(n: i32, k: i32) -> i32 {
        n += k
        n
      }
      fn main() needs { Stdio } { print(add_to(40, 2)) }`)
    assert.deepEqual(out, ['42'])
  })

  test('compound assignment type errors', () => {
    const cases = [
      ['fn main() { let x = 1\n x += 1.0 }', "cannot apply '+=' to i32 and f64 (it needs two i32 or f64 or str values of the same type)"],
      ['fn main() { let s = "a"\n s -= "b" }', "cannot apply '-=' to str and str (it needs two i32 or f64 values of the same type)"],
      ['fn main() { let s = "a"\n s *= "b" }', "cannot apply '*=' to str and str (it needs two i32 or f64 values of the same type)"],
      ['fn main() { let s = "a"\n s /= "b" }', "cannot apply '/=' to str and str (it needs two i32 or f64 values of the same type)"],
      ['fn main() { let y = 1.0\n y %= 2.0 }', "cannot apply '%=' to f64 and f64 (it needs two i32 values of the same type)"],
      ['fn main() { let y = 1.0\n y %= 2 }', "cannot apply '%=' to f64 and i32 (it needs two i32 values of the same type)"],
    ]
    for (const [src, want] of cases) {
      const errs = compileErrors(src)
      assert.ok(errs.some((e) => e.includes(want)), `${src}\n${errs.join('\n')}`)
    }
  })

  test('compound assignment to an unknown variable', () => {
    const errs = compileErrors('fn main() { x += 1 }')
    assert.ok(errs.some((e) => e.includes("unknown variable 'x' (declare it with let)")), errs.join('\n'))
  })
})
