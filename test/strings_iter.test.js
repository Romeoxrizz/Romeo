// Romeo 0.4 tests: for-in over arrays, byte-based strings (indexing, ordering, helpers).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { compile } from '../src/index.js'
import { run, formatErrors } from '../src/runner.js'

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

async function runThrows(source, message) {
  const wasm = compileOk(source)
  await assert.rejects(
    async () => { await run(wasm, { print: () => {} }) },
    (e) => { assert.equal(e.message, message); return true },
  )
}

// ── for-in over arrays ───────────────────────────────────────────────────────────────────────
describe('for-in arrays', () => {
  test('iterates i32 elements in order', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let sum = 0
        for v in [10, 20, 30, 40] {
          print(v)
          sum += v
        }
        print(sum)
      }`)
    assert.deepEqual(out, ['10', '20', '30', '40', '100'])
  })

  test('iterates f64, bool, and str elements (f64 slots are 8 bytes)', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        for x in [1.5, 2.5, 3.25] { print(x) }
        for b in [true, false, true] { print(b) }
        for s in ["a", "bb", "ccc"] { print(s + "!") }
      }`)
    assert.deepEqual(out, ['1.5', '2.5', '3.25', 'true', 'false', 'true', 'a!', 'bb!', 'ccc!'])
  })

  test('mixed-size values do not disturb f64 slots', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let xs = [1.5, 2.5, 3.5, 4.5]
        for x in xs { print(x * 2.0) }
        print(xs[2])
      }`)
    assert.deepEqual(out, ['3', '5', '7', '9', '3.5'])
  })

  test('iterates arrays of structs and enums and reads their fields/payloads', async () => {
    const { out } = await runSource(`
      struct P { x: i32, y: f64 }
      enum E { A, B(i32), C(str) }
      fn main() needs { Stdio } {
        let ps = [P { x: 1, y: 2.5 }, P { x: 3, y: 4.5 }]
        let sum = 0.0
        for p in ps {
          sum += p.y
          print(p.x)
        }
        print(sum)
        let es = [E::A, E::B(7), E::C("hi")]
        for e in es {
          match e {
            E::A => print("a"),
            E::B(v) => print(v),
            E::C(s) => print(s),
          }
        }
      }`)
    assert.deepEqual(out, ['1', '3', '7', 'a', '7', 'hi'])
  })

  test('iterates an array of arrays (pointer elements)', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let rows = [[1, 2], [3, 4], [5, 6]]
        let totals = [0, 0, 0]
        for row in rows {
          let s = 0
          for v in row { s += v }
          totals[0] = totals[0] + s
          print(s)
        }
        print(totals[0])
      }`)
    assert.deepEqual(out, ['3', '7', '11', '21'])
  })

  test('the iterable expression is evaluated exactly once, before the loop', async () => {
    const { out } = await runSource(`
      fn source() -> [i32; 3] needs { Stdio } {
        print("source")
        return [1, 2, 3]
      }
      fn main() needs { Stdio } {
        for v in source() { print(v) }
      }`)
    assert.deepEqual(out, ['source', '1', '2', '3'])
  })

  test('a function returning an array can be iterated directly', async () => {
    const { out } = await runSource(`
      fn range3() -> [i32; 3] { [7, 8, 9] }
      fn main() needs { Stdio } {
        for v in range3() { print(v) }
      }`)
    assert.deepEqual(out, ['7', '8', '9'])
  })

  test('the loop variable is scoped to the loop and may shadow an outer variable', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let v = 100
        for v in [1, 2] { print(v) }
        print(v)
      }`)
    assert.deepEqual(out, ['1', '2', '100'])
  })

  test('the loop variable is not visible after the loop', () => {
    const errs = compileErrors('fn main() { for v in [1, 2] { }\n print(v) }')
    hasError(errs, "unknown variable 'v'")
  })

  test('assigning the loop variable does not change the array (elements are copied)', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let xs = [1, 2, 3]
        for x in xs {
          x = x + 100
          print(x)
        }
        print(xs[0])
        print(xs[1])
        print(xs[2])
      }`)
    assert.deepEqual(out, ['101', '102', '103', '1', '2', '3'])
  })

  test('writes to array elements during iteration are visible on later iterations', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let xs = [1, 2, 3]
        for x in xs {
          print(x)
          if x < 3 { xs[2] = 30 }
        }
        print(xs[2])
      }`)
    assert.deepEqual(out, ['1', '2', '30', '30'])
  })

  test('struct elements are pointers: changing a field through the loop variable changes the element', async () => {
    const { out } = await runSource(`
      struct P { x: i32 }
      fn main() needs { Stdio } {
        let ps = [P { x: 1 }, P { x: 2 }]
        for p in ps { p.x = p.x * 10 }
        print(ps[0].x)
        print(ps[1].x)
      }`)
    assert.deepEqual(out, ['10', '20'])
  })

  test('break and continue work, and continue still advances the iteration', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = 0
        for v in [1, 2, 3, 4, 5, 6] {
          if v == 5 { break }
          if v % 2 == 0 { continue }
          s += v
          print(v)
        }
        print(s)
        for v in [1, 2, 3] {
          if v == 3 { continue }
          print(v * 10)
        }
        print("done")
      }`)
    assert.deepEqual(out, ['1', '3', '4', '10', '20', 'done'])
  })

  test('nested for-in and range loops: break/continue affect only the innermost loop', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        for a in [1, 2] {
          for i in 0..3 {
            if i == 1 { continue }
            if i == 2 { break }
            print(a * 10 + i)
          }
          for b in [7, 8] {
            if b == 8 { continue }
            print(a * 100 + b)
          }
        }
      }`)
    assert.deepEqual(out, ['10', '107', '20', '207'])
  })

  test('a zero-length array never runs the body', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let empty: [i32; 0] = [1; 0]
        for v in empty { print("never " + to_str(v)) }
        print("after")
      }`)
    assert.deepEqual(out, ['after'])
  })

  test('return works from inside a for-in loop', async () => {
    const { out } = await runSource(`
      fn find(xs: [i32; 5], want: i32) -> i32 {
        for x in xs {
          if x == want { return x * 2 }
        }
        -1
      }
      fn main() needs { Stdio } {
        print(find([3, 4, 5, 6, 7], 6))
        print(find([3, 4, 5, 6, 7], 9))
      }`)
    assert.deepEqual(out, ['12', '-1'])
  })

  test('for i in a..b still parses as a range loop', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        for i in 0..3 { print(i) }
        for i in 3..=3 { print(i) }
      }`)
    assert.deepEqual(out, ['0', '1', '2', '3'])
  })

  test('a non-array iterable is rejected with a clear message', () => {
    let errs = compileErrors('fn main() { for v in 5 { print(v) } }')
    hasError(errs, 'for-in loop needs an array, found i32')
    errs = compileErrors('fn main() { for c in "abc" { print(c) } }')
    hasError(errs, 'for-in loop needs an array, found str')
    errs = compileErrors('fn main() { let b = true\n for x in b { } }')
    hasError(errs, 'for-in loop needs an array, found bool')
    errs = compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1 }\n for x in p { } }')
    hasError(errs, 'for-in loop needs an array, found P')
    errs = compileErrors('fn main() { let a = [1, 2]\n for x in a[0] { } }')
    hasError(errs, 'for-in loop needs an array, found i32')
  })

  test('a for-in body must not produce a value', () => {
    let errs = compileErrors('fn main() { for v in [1, 2] { 1 } }')
    hasError(errs, 'a for-in body must not produce a value (found i32)')
    errs = compileErrors('fn main() { for v in [1, 2] { v + 1 } }')
    hasError(errs, 'a for-in body must not produce a value (found i32)')
    errs = compileErrors('fn main() { for s in ["a"] { s + "!" } }')
    hasError(errs, 'a for-in body must not produce a value (found str)')
  })

  test('a missing body brace reports the header error', () => {
    const errs = compileErrors('fn main() { let a = [1]\n for v in a b { } }')
    hasError(errs, "expected '..', '..=' or '{' after the for-in expression, found 'b'")
  })

  test('break and continue outside any loop are still rejected', () => {
    const errs = compileErrors('fn main() { break }')
    hasError(errs, "'break' can only be used inside a while or for loop")
  })

  test('the loop variable has the element type for type errors', () => {
    const errs = compileErrors('fn main() { for v in [1, 2] { let x: bool = v } }')
    hasError(errs, "let 'x' is declared bool but its value has type i32")
  })
})

// ── string indexing ──────────────────────────────────────────────────────────────────────────
describe('string indexing', () => {
  test('indexing yields UTF-8 bytes as i32', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "abc"
        print(s[0])
        print(s[1])
        print(s[2])
        print(len(s))
      }`)
    assert.deepEqual(out, ['97', '98', '99', '3'])
  })

  test('NUL and escape bytes are preserved', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "a\\0b\\n"
        print(len(s))
        print(s[0])
        print(s[1])
        print(s[2])
        print(s[3])
      }`)
    assert.deepEqual(out, ['4', '97', '0', '98', '10'])
  })

  test('multi-byte UTF-8 characters are indexed byte by byte', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let e = "é"
        print(len(e))
        print(e[0])
        print(e[1])
        let face = "😀"
        print(len(face))
        print(face[0])
        print(face[1])
        print(face[2])
        print(face[3])
        let word = "héllo"
        print(word[0])
        print(word[1])
        print(word[2])
        print(word[3])
      }`)
    assert.deepEqual(out, ['2', '195', '169', '4', '240', '159', '152', '128', '104', '195', '169', '108'])
  })

  test('out-of-bounds indexes throw the bounds error (including negative and empty strings)', async () => {
    await runThrows('fn main() needs { Stdio } { print("abc"[3]) }', 'index out of bounds: the length is 3 but the index is 3')
    await runThrows('fn main() needs { Stdio } { print("abc"[-1]) }', 'index out of bounds: the length is 3 but the index is -1')
    await runThrows('fn main() needs { Stdio } { print(""[0]) }', 'index out of bounds: the length is 0 but the index is 0')
    await runThrows('fn main() needs { Stdio } { print(""[0 - 1]) }', 'index out of bounds: the length is 0 but the index is -1')
  })

  test('bounds checks use the runtime length of a computed string', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = slice("hello", 1, 4)
        print(len(s))
        print(s[0])
        print(s[2])
      }`)
    assert.deepEqual(out, ['3', '101', '108'])
    await runThrows('fn main() needs { Stdio } {\n let s = slice("hello", 1, 4)\n print(s[3]) }', 'index out of bounds: the length is 3 but the index is 3')
  })

  test('the target and index are each evaluated once, target first', async () => {
    const { out } = await runSource(`
      fn pick() -> str needs { Stdio } {
        print("pick")
        return "xyz"
      }
      fn idx() -> i32 needs { Stdio } {
        print("idx")
        return 1
      }
      fn main() needs { Stdio } {
        print(pick()[idx()])
      }`)
    assert.deepEqual(out, ['pick', 'idx', '121'])
  })

  test('a string index is an i32 expression (usable in arithmetic and match)', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "hi"
        print(s[0] + 1)
        match s[0] {
          104 => print("h"),
          _ => print("other"),
        }
      }`)
    assert.deepEqual(out, ['105', 'h'])
  })

  test('constant strings can be indexed', async () => {
    const { out } = await runSource(`
      const GREETING = "Romeo"
      fn main() needs { Stdio } {
        print(GREETING[0])
        print(GREETING[len(GREETING) - 1])
      }`)
    assert.deepEqual(out, ['82', '111'])
  })

  test('the index must be i32', () => {
    let errs = compileErrors('fn main() { let s = "ab"\n let x = s[0.5] }')
    hasError(errs, 'string index must be i32, found f64')
    errs = compileErrors('fn main() { let s = "ab"\n let x = s["0"] }')
    hasError(errs, 'string index must be i32, found str')
    errs = compileErrors('fn main() { let s = "ab"\n let x = s[true] }')
    hasError(errs, 'string index must be i32, found bool')
  })

  test('strings are immutable: assigning to a string index is rejected', () => {
    let errs = compileErrors('fn main() { let s = "ab"\n s[0] = 65 }')
    hasError(errs, 'cannot assign to a string index: strings are immutable')
    errs = compileErrors('fn main() { let s = "ab"\n s[5] = 65 }')
    hasError(errs, 'cannot assign to a string index: strings are immutable')
    errs = compileErrors('fn main() { let s = "ab"\n s[true] = 65 }')
    hasError(errs, 'string index must be i32, found bool')
    hasError(errs, 'cannot assign to a string index: strings are immutable')
  })

  test('non-indexable values still fail with the updated message', () => {
    let errs = compileErrors('fn main() { let x = 1\n let y = x[0] }')
    hasError(errs, 'cannot index a value of type i32 (only arrays and strings can be indexed)')
    errs = compileErrors('fn main() { let b = true\n let y = b[0] }')
    hasError(errs, 'cannot index a value of type bool (only arrays and strings can be indexed)')
  })
})

// ── string ordering ──────────────────────────────────────────────────────────────────────────
describe('string ordering', () => {
  test('comparisons use byte order for ASCII, prefix and equality cases', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print("abc" < "abd")
        print("abc" < "abc")
        print("abc" <= "abc")
        print("abd" > "abc")
        print("abc" >= "abd")
        print("b" > "a")
        print("a" >= "a")
        print("app" < "apple")
        print("apple" > "app")
        print("" < "a")
        print("" <= "")
        print("a" == "a")
        print("a" != "b")
        print("a" != "a")
      }`)
    assert.deepEqual(out, [
      'true', 'false', 'true', 'true', 'false', 'true', 'true', 'true', 'true', 'true', 'true', 'true', 'true', 'false',
    ])
  })

  test('ordering is unsigned byte order, not JavaScript UTF-16 order', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        // U+E000 is 3 bytes (0xEE ...) and U+1F600 is 4 bytes (0xF0 ...): UTF-8 says U+E000 < U+1F600,
        // while UTF-16 code units would say U+E000 > U+1F600 (0xE000 > 0xD83D).
        print("\uE000" < "😀")
        print("😀" > "\uE000")
        print("é" > "z")
        print("Z" < "a")
        print("é" < "ê")
        print("h" < "é")
      }`)
    assert.deepEqual(out, ['true', 'true', 'true', 'true', 'true', 'true'])
  })

  test('comparisons work with computed strings and inside loops', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let a = slice("hello", 0, 2)
        let b = "he" + "llo"
        print(a < b)
        print(slice("hello", 2, 5) > a)
        let words = ["pear", "apple", "fig"]
        let best = words[0]
        for w in words {
          if w < best { best = w }
        }
        print(best)
      }`)
    assert.deepEqual(out, ['true', 'true', 'apple'])
  })

  test('constant string comparisons fold using byte order', async () => {
    const { out } = await runSource(`
      const LT = "app" < "apple"
      const GT = "é" > "z"
      const EQ = "abc" <= "abc"
      fn main() needs { Stdio } {
        print(LT)
        print(GT)
        print(EQ)
      }`)
    assert.deepEqual(out, ['true', 'true', 'true'])
  })

  test('mixed operand types are rejected', () => {
    const cases = [
      ['fn main() { let x = "a" < 1 }', "operator '<' expects two i32, two f64 or two str operands, found str and i32"],
      ['fn main() { let x = 1 <= "a" }', "operator '<=' expects two i32, two f64 or two str operands, found i32 and str"],
      ['fn main() { let x = true > false }', "operator '>' expects two i32, two f64 or two str operands, found bool and bool"],
      ['const X = "a" >= 1\nfn main() { }', "operator '>=' expects two i32, two f64 or two str operands, found str and i32"],
    ]
    for (const [src, want] of cases) {
      hasError(compileErrors(src), want)
    }
  })
})

// ── string helper builtins ───────────────────────────────────────────────────────────────────
describe('string helpers', () => {
  test('contains: true/false, empty needle, needle longer than string, UTF-8', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(contains("hello world", "o w"))
        print(contains("hello world", "xyz"))
        print(contains("hello", ""))
        print(contains("hello", "hello"))
        print(contains("hello", "hello!"))
        print(contains("héllo", "él"))
        print(contains("héllo", "éx"))
        print(contains("", ""))
        print(contains("", "a"))
        print(contains("aaa", "aa"))
        print(contains("Hello", "hello"))
      }`)
    assert.deepEqual(out, ['true', 'false', 'true', 'true', 'false', 'true', 'false', 'true', 'false', 'true', 'false'])
  })

  test('starts_with and ends_with: boundaries, empty needles, longer needles', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(starts_with("hello", "he"))
        print(starts_with("hello", "lo"))
        print(starts_with("hello", ""))
        print(starts_with("hello", "hello"))
        print(starts_with("hello", "hello!"))
        print(starts_with("", ""))
        print(starts_with("", "a"))
        print(ends_with("hello", "lo"))
        print(ends_with("hello", "he"))
        print(ends_with("hello", ""))
        print(ends_with("hello", "hello"))
        print(ends_with("hello", "xhello"))
        print(ends_with("", ""))
        print(ends_with("héllo", "lo"))
        print(starts_with("héllo", "hé"))
      }`)
    assert.deepEqual(out, [
      'true', 'false', 'true', 'true', 'false', 'true', 'false',
      'true', 'false', 'true', 'true', 'false', 'true', 'true', 'true',
    ])
  })

  test('index_of returns the first byte offset or -1', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(index_of("hello", "l"))
        print(index_of("hello", "ll"))
        print(index_of("hello", "z"))
        print(index_of("hello", ""))
        print(index_of("", ""))
        print(index_of("", "a"))
        print(index_of("banana", "na"))
        print(index_of("banana", "ana"))
        print(index_of("aaa", "aa"))
        print(index_of("hello", "hello"))
        print(index_of("hello", "hello!"))
        print(index_of("héllo", "l"))
        print(index_of("héllo", "é"))
      }`)
    assert.deepEqual(out, ['2', '2', '-1', '0', '0', '-1', '2', '1', '0', '0', '-1', '3', '1'])
  })

  test('slice returns a new string for [start, end) and handles empty/full ranges', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "hello"
        print(slice(s, 1, 4))
        print(slice(s, 0, 5))
        print(len(slice(s, 2, 2)))
        print("[" + slice(s, 2, 2) + "]")
        print(slice(s, 0, 0))
        print(len(slice("", 0, 0)))
        print(slice("hello", 4, 5))
      }`)
    assert.deepEqual(out, ['ell', 'hello', '0', '[]', '', '0', 'o'])
  })

  test('slice bounds are checked at runtime with a clear message', async () => {
    const base = 'fn main() needs { Stdio } {\n let s = "hello"\n print(slice(s, START, END))\n}'
    await runThrows(base.replace('START', '-1').replace('END', '2'), 'slice out of bounds: start -1, end 2, length 5')
    await runThrows(base.replace('START', '4').replace('END', '2'), 'slice out of bounds: start 4, end 2, length 5')
    await runThrows(base.replace('START', '0').replace('END', '6'), 'slice out of bounds: start 0, end 6, length 5')
    await runThrows(base.replace('START', '6').replace('END', '6'), 'slice out of bounds: start 6, end 6, length 5')
    await runThrows('fn main() needs { Stdio } { print(slice("", 0, 1)) }', 'slice out of bounds: start 0, end 1, length 0')
    await runThrows('fn main() needs { Stdio } { print(slice("", -1, 0)) }', 'slice out of bounds: start -1, end 0, length 0')
  })

  test('slice works on byte offsets and can produce invalid UTF-8 without corrupting memory', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let e = "é"
        let first = slice(e, 0, 1)
        print(len(first))
        print(first[0])
        print(e == "é")
        print(len(e))
        print(e[1])
        let whole = slice(e, 0, 2)
        print(whole == e)
      }`)
    assert.deepEqual(out, ['1', '195', 'true', '2', '169', 'true'])
  })

  test('printing a sliced invalid UTF-8 string replaces undecodable bytes', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        print(slice("é", 0, 1))
        print("after")
      }`)
    assert.deepEqual(out, ['\uFFFD', 'after'])
  })

  test('slice and other helpers keep NUL bytes', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "a\\0b\\0c"
        print(len(s))
        let mid = slice(s, 1, 4)
        print(len(mid))
        print(mid[0])
        print(mid[1])
        print(mid[2])
        print(contains(s, "\\0b"))
        print(index_of(s, "\\0"))
      }`)
    assert.deepEqual(out, ['5', '3', '0', '98', '0', 'true', '1'])
  })

  test('slice results compose: concat, compare, len, index, function arguments', async () => {
    const { out } = await runSource(`
      fn shout(s: str) -> str { s + "!" }
      fn main() needs { Stdio } {
        let s = "Romeo is here"
        let name = slice(s, 0, 5)
        print(shout(name))
        print(len(name))
        print(name == "Romeo")
        print(name > "Romen")
        print(name[4])
        print(slice(s + "!", 6, 8))
        print(index_of(s, slice(s, 1, 3)))
        print(contains(s, slice(s, 6, 8)))
        print(starts_with(s, name))
        print(ends_with(s, slice(s, 9, 13)))
      }`)
    assert.deepEqual(out, ['Romeo!', '5', 'true', 'true', '111', 'is', '1', 'true', 'true', 'true'])
  })

  test('helpers use constant arguments and results feed match/if expressions', async () => {
    const { out } = await runSource(`
      const TEXT = "abcabc"
      fn main() needs { Stdio } {
        print(slice(TEXT, 1, 4))
        print(contains(TEXT, "bc"))
        print(starts_with(TEXT, "ab"))
        let r = if ends_with(TEXT, "bc") { "yes" } else { "no" }
        print(r)
      }`)
    assert.deepEqual(out, ['bca', 'true', 'true', 'yes'])
  })

  test('helpers are pure: calling functions do not need effects', async () => {
    const { out } = await runSource(`
      fn info(s: str) -> i32 {
        if contains(s, "a") && starts_with(s, "a") && ends_with(s, "z") && index_of(s, "z") == 1 {
          len(slice(s, 0, 1))
        } else { 0 }
      }
      fn main() needs { Stdio } { print(info("az")) }`)
    assert.deepEqual(out, ['1'])
  })

  test('builtin names cannot be redefined as functions or constants', () => {
    for (const name of ['contains', 'starts_with', 'ends_with', 'index_of', 'slice']) {
      hasError(compileErrors(`fn ${name}() { }`), `'${name}' is a builtin and cannot be redefined`)
      hasError(compileErrors(`const ${name} = 1\nfn main() { }`), `'${name}' is a builtin and cannot be redefined`)
    }
  })

  test('wrong argument counts are reported', () => {
    const cases = [
      ['contains("a")', "contains expects 2 arguments, found 1"],
      ['contains("a", "b", "c")', 'contains expects 2 arguments, found 3'],
      ['starts_with("a")', 'starts_with expects 2 arguments, found 1'],
      ['ends_with("a", "b", "c")', 'ends_with expects 2 arguments, found 3'],
      ['index_of()', 'index_of expects 2 arguments, found 0'],
      ['slice("a", 0)', 'slice expects 3 arguments, found 2'],
      ['slice("a", 0, 1, 2)', 'slice expects 3 arguments, found 4'],
    ]
    for (const [call, want] of cases) {
      hasError(compileErrors(`fn main() { let x = ${call} }`), want)
    }
  })

  test('wrong argument types are reported per argument', () => {
    const cases = [
      ['contains(1, "a")', "argument 1 of 'contains' must be str, found i32"],
      ['contains("a", 1)', "argument 2 of 'contains' must be str, found i32"],
      ['starts_with("a", true)', "argument 2 of 'starts_with' must be str, found bool"],
      ['ends_with("a", 2.0)', "argument 2 of 'ends_with' must be str, found f64"],
      ['index_of(1, "a")', "argument 1 of 'index_of' must be str, found i32"],
      ['slice(1, 0, 1)', "argument 1 of 'slice' must be str, found i32"],
      ['slice("a", "b", 1)', "argument 2 of 'slice' must be i32, found str"],
      ['slice("a", 0, 1.0)', "argument 3 of 'slice' must be i32, found f64"],
      ['let s = "a"\n let x = slice(s, 0, true)', "argument 3 of 'slice' must be i32, found bool"],
    ]
    for (const [expr, want] of cases) {
      const src = expr.startsWith('let ') ? `fn main() { ${expr} }` : `fn main() { let x = ${expr} }`
      hasError(compileErrors(src), want)
    }
  })

  test('bool and i32 results have the right types', () => {
    let errs = compileErrors('fn main() { let b: bool = contains("a", "a")\n let c: bool = index_of("a", "a")\n let d: i32 = slice("a", 0, 1) }')
    hasError(errs, "let 'c' is declared bool but its value has type i32")
    hasError(errs, "let 'd' is declared i32 but its value has type str")
    errs = compileErrors('fn main() { let b: i32 = starts_with("a", "a")\n let c: i32 = ends_with("a", "a") }')
    hasError(errs, "let 'b' is declared i32 but its value has type bool")
    hasError(errs, "let 'c' is declared i32 but its value has type bool")
  })

  test('builtin results work in conditions and compound assignment', async () => {
    const { out } = await runSource(`
      fn main() needs { Stdio } {
        let s = "banana"
        let n = 0
        let at = index_of(s, "a")
        while at >= 0 {
          n += 1
          // search the remainder by slicing after the found byte
          s = slice(s, at + 1, len(s))
          at = index_of(s, "a")
        }
        print(n)
        if contains("banana", "nan") && starts_with("banana", "ban") && ends_with("banana", "ana") {
          print("ok")
        }
      }`)
    assert.deepEqual(out, ['3', 'ok'])
  })
})
