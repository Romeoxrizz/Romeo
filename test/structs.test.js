// Romeo 0.3 tests: structs, enums with payloads, and match.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

// ── structs ─────────────────────────────────────────────────────────────────────────────────
describe('structs', () => {
  test('literal, field access, and fields written out of declaration order', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      fn main() needs { Stdio } {
        let p = Point { y: 2.5, x: 7 }
        print(p.x)
        print(p.y)
        print(p.x + 1)
      }`)
    assert.deepEqual(out, ['7', '2.5', '8'])
  })

  test('field assignment and nested field access/assignment', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      struct Line { start: Point, end: Point, label: str }
      fn main() needs { Stdio } {
        let l = Line {
          start: Point { x: 0, y: 0.5 },
          end: Point { x: 3, y: 4.5 },
          label: "diag",
        }
        l.end.x = 10
        l.start.y = 1.5
        l.label = "updated"
        print(l.start.x)
        print(l.start.y)
        print(l.end.x)
        print(l.end.y)
        print(l.label)
      }`)
    assert.deepEqual(out, ['0', '1.5', '10', '4.5', 'updated'])
  })

  test('mixed-size fields are laid out with alignment and keep their values', async () => {
    const { out } = await runSource(`
      struct Mixed { a: i32, b: f64, c: i32, d: f64, e: bool, f: str }
      fn main() needs { Stdio } {
        let m = Mixed { a: 11, b: 2.25, c: 33, d: 4.5, e: true, f: "tail" }
        m.c = 44
        m.d = 5.5
        print(m.a)
        print(m.b)
        print(m.c)
        print(m.d)
        print(m.e)
        print(m.f)
      }`)
    assert.deepEqual(out, ['11', '2.25', '44', '5.5', 'true', 'tail'])
  })

  test('struct values are references: assigning or passing copies the pointer, not the fields', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      fn move_x(p: Point) { p.x = p.x + 10 }
      fn main() needs { Stdio } {
        let p = Point { x: 1, y: 2.5 }
        let q = p
        q.x = 7
        print(p.x)
        move_x(p)
        print(p.x)
        print(q.x)
        p = Point { x: 100, y: 0.0 }
        print(q.x)
        print(p.x)
      }`)
    assert.deepEqual(out, ['7', '17', '17', '17', '100'])
  })

  test('structs in arrays: indexing, field loads/stores, and repeated pointers', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      struct Holder { points: [Point; 2], count: i32 }
      fn main() needs { Stdio } {
        let a = [Point { x: 1, y: 1.5 }, Point { x: 2, y: 2.5 }]
        a[1].x = 20
        print(a[0].x)
        print(a[1].x)
        print(a[1].y)
        let h = Holder { points: a, count: 2 }
        print(h.points[1].x)
        h.points[0].y = 9.5
        print(a[0].y)
        let repeated = [Point { x: 5, y: 5.5 }; 3]
        repeated[1].x = 6
        print(repeated[0].x)
        print(repeated[2].x)
      }`)
    assert.deepEqual(out, ['1', '20', '2.5', '20', '9.5', '6', '6'])
  })

  test('structs as function arguments and return values', async () => {
    const { out } = await runSource(`
      struct Pair { a: i32, b: i32 }
      fn make(a: i32, b: i32) -> Pair { Pair { a: a, b: b } }
      fn swap(p: Pair) -> Pair { Pair { a: p.b, b: p.a } }
      fn sum(p: Pair) -> i32 { p.a + p.b }
      fn main() needs { Stdio } {
        let p = make(3, 4)
        let q = swap(p)
        print(sum(p))
        print(q.a)
        print(q.b)
      }`)
    assert.deepEqual(out, ['7', '4', '3'])
  })

  test('type declarations may appear after functions that use them', async () => {
    const { out } = await runSource(`
      fn width(r: Rect) -> i32 { r.width }
      fn main() needs { Stdio } {
        print(width(Rect { width: 42 }))
      }
      struct Rect { width: i32 }
    `)
    assert.deepEqual(out, ['42'])
  })

  test('constants can size array fields, and recursive type references are allowed as pointers', async () => {
    const wasm = compileOk(`
      const N = 3
      struct Node { value: i32, children: [i32; N], next: Node }
      struct Buf { xs: [i32; 4] }
      fn keep(n: Node) -> Node { n }
      fn main() { }
    `)
    assert.equal(WebAssembly.validate(wasm), true)
  })

  test('empty struct literal and matching it with a wildcard', async () => {
    const { out } = await runSource(`
      struct Empty { }
      fn main() needs { Stdio } {
        let e = Empty { }
        print(match e { _ => 5 })
      }`)
    assert.deepEqual(out, ['5'])
  })

  test('struct literal commas: trailing comma allowed, separators required', () => {
    assert.doesNotThrow(() => compileOk(`
      struct P { x: i32, y: i32 }
      fn main() { let p = P { x: 1, y: 2, } }`))
    hasError(compileErrors(`
      struct P { x: i32, y: i32 }
      fn main() { let p = P { x: 1 y: 2 } }`), "expected ',' or '}' in struct literal, found 'y'")
    hasError(compileErrors(`
      struct P { x: i32, y: i32 }
      fn main() { let p = P { x: 1, y 2 } }`), "expected ':' after the field name, found number '2'")
  })

  test('header ambiguity: bare `p` before a block is not a struct literal', async () => {
    const { out } = await runSource(`
      struct P { x: i32 }
      fn main() needs { Stdio } {
        let p = P { x: 2 }
        if p.x == 2 { print("if ok") }
        let go = true
        while go { print("while ok")
          go = false }
        for i in 0..2 { print("for " + to_str(i)) }
      }`)
    assert.deepEqual(out, ['if ok', 'while ok', 'for 0', 'for 1'])
  })

  test('struct literals are allowed inside parentheses, calls, arrays, and index expressions of headers', async () => {
    const { out } = await runSource(`
      struct P { x: i32 }
      fn is_two(p: P) -> bool { p.x == 2 }
      fn start(p: P) -> i32 { p.x }
      fn finish(p: P) -> i32 { p.x + 2 }
      fn main() needs { Stdio } {
        if is_two(P { x: 2 }) { print("call in if") }
        if (P { x: 3 }).x == 3 { print("paren in if") }
        while is_two(P { x: 2 }) { print("call in while")
          break }
        let total = 0
        for i in start(P { x: 1 })..finish(P { x: 1 }) { total = total + i }
        print(total)
        print(match is_two(P { x: 2 }) { true => "call in match", false => "no" })
        print(match (P { x: 4 }).x { 4 => "paren in match", _ => "no" })
      }`)
    assert.deepEqual(out, ['call in if', 'paren in if', 'call in while', '3', 'call in match', 'paren in match'])
  })

  test('struct compile errors cover unknown types, missing/extra/duplicate fields, and types', () => {
    hasError(compileErrors('fn f(p: Nope) { }'), "unknown type 'Nope'")
    hasError(compileErrors('fn main() { let p = Nope { x: 1 } }'), "unknown type 'Nope'")
    hasError(compileErrors('enum E { A }\nfn main() { let x = E { } }'), "'E' is an enum, not a struct; construct it with E::Variant(...)")
    hasError(compileErrors('struct P { x: i32, y: i32 }\nfn main() { let p = P { x: 1 } }'), "missing field 'y' in 'P' literal")
    hasError(compileErrors('struct P { x: i32, y: i32, z: i32 }\nfn main() { let p = P { x: 1 } }'), "missing fields 'y', 'z' in 'P' literal")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1, z: 2 } }'), "struct 'P' has no field 'z'")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1, x: 2 } }'), "duplicate field 'x' in 'P' literal")
    hasError(compileErrors('struct P { x: i32, y: f64 }\nfn main() { let p = P { x: 1.5, y: 2.0 } }'), "field 'x' of 'P' must be i32, found f64")
    hasError(compileErrors('struct P { x: i32 }\nfn f() { }\nfn main() { let p = P { x: f() } }'), "field 'x' of 'P' must produce a value, found void")
  })

  test('field access/assignment compile errors', () => {
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1 }\n let y = p.z }'), "struct 'P' has no field 'z'")
    hasError(compileErrors('fn main() { let x = 1\n let y = x.foo }'), "cannot access field 'foo' on a value of type i32 (only structs have fields)")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1 }\n p.x = true }'), "cannot assign bool to field 'x' of type i32")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1 }\n p.x += 1 }'), "compound assignment to a struct field is not supported; write p.x = p.x + ... instead")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let p = P { x: 1 }\n let q = p == p }'), "operator '==' cannot compare structs (field-wise equality is not implemented yet)")
    hasError(compileErrors('struct P { x: i32 }\nfn main() needs { Stdio } { let p = P { x: 1 }\n print(p) }'), "print expects i32, f64, bool or str, found P")
    hasError(compileErrors('struct P { x: i32 }\nfn main() needs { Stdio } { let p = P { x: 1 }\n print(to_str(p)) }'), "to_str expects i32, f64, bool or str, found P")
  })

  test('type declaration compile errors', () => {
    hasError(compileErrors('struct P { x: i32 }\nenum P { A }'), "duplicate type 'P'")
    hasError(compileErrors('struct P { x: i32, x: f64 }'), "duplicate field 'x' in struct 'P'")
    hasError(compileErrors('struct P { x: Nope }\nfn main() { }'), "unknown type 'Nope'")
    hasError(compileErrors('enum E { A, A(i32) }'), "duplicate variant 'A' in enum 'E'")
    hasError(compileErrors('enum E { }'), "enum 'E' must declare at least one variant")
    hasError(compileErrors('struct P { x: i32 y: i32 }'), "expected ',' or '}' after field 'x', found 'y'")
    hasError(compileErrors('struct P { x: i32, }\nenum E { A B }'), "expected ',' or '}' after variant 'A', found 'B'")
    hasError(compileErrors('struct P { x: i32 }\nconst C = P { x: 1 }\nfn main() { }'), 'this expression is not allowed in a constant expression')
  })
})

// ── enums ───────────────────────────────────────────────────────────────────────────────────
describe('enums', () => {
  test('unit and payload variants, construction, and matching', async () => {
    const { out } = await runSource(`
      enum Shape { Empty, Circle(f64), Rect(f64, f64) }
      fn area(s: Shape) -> f64 {
        match s {
          Shape::Empty => 0.0,
          Shape::Circle(r) => 3.0 * r * r,
          Shape::Rect(w, h) => w * h,
        }
      }
      fn name(s: Shape) -> str {
        match s {
          Shape::Empty => "empty",
          Shape::Circle(r) => "circle(" + to_str(r) + ")",
          Shape::Rect(w, h) => "rect(" + to_str(w) + "x" + to_str(h) + ")",
        }
      }
      fn main() needs { Stdio } {
        let a = Shape::Empty
        let b = Shape::Empty()
        let c = Shape::Circle(2.0)
        let d = Shape::Rect(3.0, 4.0)
        print(area(a))
        print(area(b))
        print(area(c))
        print(area(d))
        print(name(a))
        print(name(c))
        print(name(d))
      }`)
    assert.deepEqual(out, ['0', '0', '12', '12', 'empty', 'circle(2)', 'rect(3x4)'])
  })

  test('payload layouts with mixed sizes, strings, structs, and enums', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      enum Inner { A, B(i32) }
      enum Big { Small, Mixed(i32, f64, i32, f64), Text(str), Pt(Point), Nested(Inner, bool) }
      fn show(v: Big) -> str {
        match v {
          Big::Small => "small",
          Big::Mixed(a, b, c, d) => to_str(a) + ":" + to_str(b) + ":" + to_str(c) + ":" + to_str(d),
          Big::Text(t) => "text=" + t,
          Big::Pt(p) => "pt=" + to_str(p.x) + "," + to_str(p.y),
          Big::Nested(Inner::B(n), true) => "nested-b-true=" + to_str(n),
          Big::Nested(_, _) => "nested-other",
        }
      }
      fn inner_n(v: Big) -> i32 {
        match v { Big::Nested(Inner::B(n), false) => n, Big::Nested(_, _) => -2, _ => -1 }
      }
      fn main() needs { Stdio } {
        print(show(Big::Small))
        print(show(Big::Mixed(1, 2.5, 3, 4.5)))
        print(show(Big::Text("hello")))
        print(show(Big::Pt(Point { x: 7, y: 8.5 })))
        print(show(Big::Nested(Inner::B(9), true)))
        print(show(Big::Nested(Inner::A, true)))
        print(show(Big::Nested(Inner::A, false)))
        print(inner_n(Big::Nested(Inner::B(42), false)))
        print(inner_n(Big::Mixed(1, 2.5, 3, 4.5)))
      }`)
    assert.deepEqual(out, ['small', '1:2.5:3:4.5', 'text=hello', 'pt=7,8.5', 'nested-b-true=9', 'nested-other', 'nested-other', '42', '-1'])
  })

  test('enum arithmetic, arrays of enums, storage in structs, and enum results', async () => {
    const { out } = await runSource(`
      enum Bit { Zero, One }
      struct Cell { bit: Bit, weight: i32 }
      fn value(b: Bit) -> i32 { match b { Bit::Zero => 0, Bit::One => 1 } }
      fn main() needs { Stdio } {
        let bits = [Bit::One, Bit::Zero, Bit::One]
        let c = Cell { bit: Bit::Zero, weight: 5 }
        c.bit = Bit::One
        print(value(bits[0]) + value(bits[1]) + value(bits[2]))
        print(value(c.bit))
        let chosen = match 2 { 2 => Bit::One, _ => Bit::Zero }
        print(value(chosen))
      }`)
    assert.deepEqual(out, ['2', '1', '1'])
  })

  test('enum constructor compile errors', () => {
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let x = P::A }'), "'P' is a struct, not an enum; construct it with P { ... }")
    hasError(compileErrors('fn main() { let x = Nope::A }'), "unknown enum 'Nope'")
    hasError(compileErrors('enum E { A }\nfn main() { let x = E::B }'), "enum 'E' has no variant 'B'")
    hasError(compileErrors('enum E { A(i32, i32), B }\nfn main() { let x = E::A(1) }'), "variant 'A' of enum 'E' expects 2 values, found 1")
    hasError(compileErrors('enum E { A(i32) }\nfn main() { let x = E::A(1, 2) }'), "variant 'A' of enum 'E' expects 1 value, found 2")
    hasError(compileErrors('enum E { A }\nfn main() { let x = E::A(1) }'), "variant 'A' of enum 'E' expects 0 values, found 1")
    hasError(compileErrors('enum E { A(f64) }\nfn main() { let x = E::A(1) }'), "argument 1 of E::A must be f64, found i32")
    hasError(compileErrors('enum E { A(f64, i32) }\nfn main() { let x = E::A(true, 1) }'), "argument 1 of E::A must be f64, found bool")
    hasError(compileErrors('enum E { A(i32, bool) }\nfn main() { let x = E::A(1, 2) }'), "argument 2 of E::A must be bool, found i32")
    hasError(compileErrors('enum E { A }\nfn main() { let e = E::A\n let q = e == e }'), "operator '==' cannot compare enums (structural equality is not implemented yet)")
    hasError(compileErrors('enum E { A }\nfn main() needs { Stdio } { let e = E::A\n print(e) }'), "print expects i32, f64, bool or str, found E")
    hasError(compileErrors('enum E { A }\nfn f(e: E) -> i32 { e + 1 }'), "operator '+' expects")
  })
})

// ── match ───────────────────────────────────────────────────────────────────────────────────
describe('match', () => {
  test('integer literal patterns, order, and wildcard', async () => {
    const { out } = await runSource(`
      fn kind(n: i32) -> str {
        match n {
          0 => "zero",
          -1 => "minus one",
          -2147483648 => "min",
          2147483647 => "max",
          _ => "other",
        }
      }
      fn main() needs { Stdio } {
        print(kind(0))
        print(kind(-1))
        print(kind(-2147483648))
        print(kind(2147483647))
        print(kind(5))
        print(match 2 { 1 => "one", _ => "not one" })
        print(match 2 { 1 => "one", 2 => "two", 3 => "three", _ => "other" })
        print(match 4 { 4 => "first", 4 => "second", _ => "third" })
      }`)
    // The last arm is unreachable; arms are tried in source order and that is allowed.
    assert.deepEqual(out, ['zero', 'minus one', 'min', 'max', 'other', 'not one', 'two', 'first'])
  })

  test('float literal patterns', async () => {
    const { out } = await runSource(`
      fn kind(x: f64) -> str {
        match x {
          0.0 => "zero",
          -1.5 => "neg",
          2.5 => "two-and-half",
          _ => "other",
        }
      }
      fn main() needs { Stdio } {
        print(kind(0.0))
        print(kind(-1.5))
        print(kind(2.5))
        print(kind(9.0))
        print(match 1.0 + 1.5 { 2.5 => "computed", _ => "no" })
      }`)
    assert.deepEqual(out, ['zero', 'neg', 'two-and-half', 'other', 'computed'])
  })

  test('string literal patterns compare contents, not addresses', async () => {
    const { out } = await runSource(`
      fn kind(s: str) -> i32 {
        match s {
          "" => 0,
          "hi" => 1,
          "bye" => 2,
          _ => 3,
        }
      }
      fn main() needs { Stdio } {
        print(kind(""))
        print(kind("hi"))
        print(kind("bye"))
        print(kind("hi" + ""))
        print(kind("nope"))
        print(kind("h" + "i"))
      }`)
    assert.deepEqual(out, ['0', '1', '2', '1', '3', '1'])
  })

  test('bool patterns must cover both values or use a wildcard', async () => {
    const { out } = await runSource(`
      fn both(b: bool) -> i32 { match b { true => 10, false => 20 } }
      fn wild(b: bool) -> i32 { match b { true => 1, _ => 0 } }
      fn bind(b: bool) -> bool { match b { x => x } }
      fn main() needs { Stdio } {
        print(both(true))
        print(both(false))
        print(wild(true))
        print(wild(false))
        print(bind(false))
      }`)
    assert.deepEqual(out, ['10', '20', '1', '0', 'false'])
    hasError(compileErrors('fn f(b: bool) -> i32 { match b { true => 1 } }'), 'match on bool is not exhaustive; missing: false')
    hasError(compileErrors('fn f(b: bool) -> i32 { match b { false => 1 } }'), 'match on bool is not exhaustive; missing: true')
    hasError(compileErrors('fn f(b: bool) -> i32 { match b { 1 => 1, _ => 0 } }'), 'match pattern has type i32, but the value being matched has type bool')
  })

  test('enum patterns and exhaustiveness over variants', async () => {
    const { out } = await runSource(`
      enum Color { Red, Green, Blue }
      fn code(c: Color) -> i32 {
        match c { Color::Red => 1, Color::Green => 2, Color::Blue => 3 }
      }
      enum Maybe { Nothing, Just(i32) }
      fn unwrap_or(m: Maybe, fallback: i32) -> i32 {
        match m { Maybe::Just(v) => v, Maybe::Nothing => fallback }
      }
      fn ignore(m: Maybe) -> i32 {
        match m { Maybe::Just(_) => 1, Maybe::Nothing => 0 }
      }
      fn bind_whole(m: Maybe) -> i32 {
        match m { Maybe::Just(x) => x * 2, other => unwrap_or(other, 7) }
      }
      fn main() needs { Stdio } {
        print(code(Color::Red) + code(Color::Green) + code(Color::Blue))
        print(unwrap_or(Maybe::Just(41), 0))
        print(unwrap_or(Maybe::Nothing, 9))
        print(ignore(Maybe::Just(1)))
        print(ignore(Maybe::Nothing))
        print(bind_whole(Maybe::Just(5)))
        print(bind_whole(Maybe::Nothing))
      }`)
    assert.deepEqual(out, ['6', '41', '9', '1', '0', '10', '7'])
    hasError(compileErrors(`
      enum E { A, B, C }
      fn f(e: E) -> i32 { match e { E::A => 1, E::B => 2 } }`), 'match on E is not exhaustive; missing: C')
    hasError(compileErrors(`
      enum E { A, B, C }
      fn f(e: E) -> i32 { match e { E::A => 1 } }`), 'match on E is not exhaustive; missing: B, C')
  })

  test('a payload arm covers a variant only when its subpatterns are irrefutable', async () => {
    const { out } = await runSource(`
      enum E { A(i32), B(i32, i32), C }
      fn f(e: E) -> i32 {
        match e {
          E::A(0) => 100,
          E::A(n) => n,
          E::B(_, _) => 200,
          E::C => 300,
        }
      }
      fn main() needs { Stdio } {
        print(f(E::A(0)))
        print(f(E::A(5)))
        print(f(E::B(1, 2)))
        print(f(E::C))
      }`)
    assert.deepEqual(out, ['100', '5', '200', '300'])
    hasError(compileErrors(`
      enum E { A(i32), B }
      fn f(e: E) -> i32 { match e { E::A(0) => 1, E::B => 2 } }`), 'match on E is not exhaustive; missing: A')
  })

  test('nested enum patterns work; exhaustiveness does not combine several arms for one top-level variant', async () => {
    const { out } = await runSource(`
      enum Opt { None, Some(i32) }
      enum Wrap { W(Opt), E }
      fn unwrap(w: Wrap) -> i32 {
        match w {
          Wrap::W(Opt::Some(n)) => n,
          Wrap::W(Opt::None) => 0,
          Wrap::W(_) => -1,
          Wrap::E => 7,
        }
      }
      fn main() needs { Stdio } {
        print(unwrap(Wrap::W(Opt::Some(42))))
        print(unwrap(Wrap::W(Opt::None)))
        print(unwrap(Wrap::E))
      }`)
    assert.deepEqual(out, ['42', '0', '7'])
    // Opt::Some(n) alone only matches one Opt variant, so it does not make Wrap::W covered;
    // an extra Wrap::W(_) arm is required by this checker's simple exhaustiveness rule.
    const errs = compileErrors(`
      enum Opt { None, Some(i32) }
      enum Wrap { W(Opt), E }
      fn f(w: Wrap) -> i32 {
        match w { Wrap::W(Opt::Some(n)) => n, Wrap::W(Opt::None) => 0, Wrap::E => 7 }
      }`)
    hasError(errs, 'match on Wrap is not exhaustive; missing: W')
  })

  test('top-level wildcard or binding makes any enum/bool/struct match exhaustive', async () => {
    const { out } = await runSource(`
      enum E { A, B, C }
      struct P { x: i32 }
      fn any_e(e: E) -> i32 { match e { _ => 1 } }
      fn bind_e(e: E) -> i32 { match e { other => match other { E::A => 10, E::B => 20, E::C => 30 } } }
      fn any_p(p: P) -> i32 { match p { q => q.x } }
      fn any_b(b: bool) -> i32 { match b { x => if x { 1 } else { 0 } } }
      fn main() needs { Stdio } {
        print(any_e(E::C))
        print(bind_e(E::B))
        print(any_p(P { x: 8 }))
        print(any_b(true))
        print(any_b(false))
      }`)
    assert.deepEqual(out, ['1', '20', '8', '1', '0'])
  })

  test('match is an expression yielding scalars, structs, enums, and arrays', async () => {
    const { out } = await runSource(`
      struct Point { x: i32, y: f64 }
      enum E { A(i32), B }
      fn main() needs { Stdio } {
        let i = match 1 { 1 => 10, _ => 20 }
        let f = match 2 { 1 => 1.5, _ => 2.5 }
        let s = match 3 { 3 => "three", _ => "other" }
        let p = match true { true => Point { x: 8, y: 9.5 }, false => Point { x: 0, y: 0.0 } }
        let e = match 1 { 1 => E::A(5), _ => E::B }
        let a = match 3 { 0 => [1, 2], _ => [3, 4] }
        print(i)
        print(f)
        print(s)
        print(p.x)
        print(p.y)
        print(match e { E::A(v) => v, E::B => -1 })
        print(a[1])
      }`)
    assert.deepEqual(out, ['10', '2.5', 'three', '8', '9.5', '5', '4'])
  })

  test('block arms, statements, trailing commas, and match statements', async () => {
    const { out } = await runSource(`
      fn classify(n: i32) -> str {
        match n {
          0 => {
            let label = "zero"
            label
          },
          1 => { "one" },
          _ => "many",
        }
      }
      fn main() needs { Stdio } {
        print(classify(0))
        print(classify(1))
        print(classify(9))
        match 2 {
          1 => { print("one") },
          _ => { print("other")
            print("block tail is void")
          },
        }
        match 3 { 3 => print("single-arm statement"), _ => { } }
        print("after")
      }`)
    assert.deepEqual(out, ['zero', 'one', 'many', 'other', 'block tail is void', 'single-arm statement', 'after'])
  })

  test('the scrutinee is evaluated exactly once', async () => {
    const { out } = await runSource(`
      struct Box { n: i32 }
      fn bump(b: Box) -> i32 { b.n = b.n + 1
        b.n }
      fn main() needs { Stdio } {
        let b = Box { n: 0 }
        let result = match bump(b) {
          1 => 10,
          2 => 20,
          _ => 30,
        }
        print(result)
        print(b.n)
      }`)
    assert.deepEqual(out, ['10', '1'])
  })

  test('bindings are scoped to their arm, shadow outer names, and may bind the whole value', async () => {
    const { out } = await runSource(`
      struct P { x: i32 }
      fn main() needs { Stdio } {
        let x = 100
        let p = P { x: 4 }
        let r = match 5 {
          x => {
            let doubled = x * 2
            doubled
          },
        }
        print(r)
        print(x)
        let v = match p { whole => whole.x + 1 }
        print(v)
        let arr = [9, 8]
        print(match arr { a => a[0] + a[1] })
        let e = match 0 {
          0 => { let x = 7
            x },
          _ => x,
        }
        print(e)
        print(x)
      }`)
    assert.deepEqual(out, ['10', '100', '5', '17', '7', '100'])
  })

  test('match in tail position, in call arguments, and nested matches', async () => {
    const { out } = await runSource(`
      fn f(n: i32) -> i32 {
        match n {
          0 => 1,
          _ => n * match n - 1 {
            0 => 10,
            _ => 2,
          },
        }
      }
      fn main() needs { Stdio } {
        print(f(0))
        print(f(1))
        print(f(3))
        print(match 1 { 1 => match false { true => "a", false => "b" }, _ => "c" })
      }`)
    // f(1) = 1 * 10 = 10; f(3) = 3 * 2 = 6.
    assert.deepEqual(out, ['1', '10', '6', 'b'])
  })

  test('exhaustiveness and arm type compile errors', () => {
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 0 => 1, 1 => 2 } }'), "match on i32 is not exhaustive; add a wildcard arm '_ => ...'")
    hasError(compileErrors('fn f(x: f64) -> i32 { match x { 1.0 => 1 } }'), "match on f64 is not exhaustive; add a wildcard arm '_ => ...'")
    hasError(compileErrors('struct P { x: i32 }\nfn f(p: P) -> i32 { match p { _ => 1 }\n 0 }'), 'unused i32 value')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 0 => 1, _ => true } }'), 'match arms have different types: i32 and bool')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 0 => 1, _ => { let x = 2 } } }'), 'match arms must all produce a value or all produce nothing (first arm: i32, this arm: void)')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 0 => { let x = 1 }, _ => 2 } }'), 'match arms must all produce a value or all produce nothing (first arm: void, this arm: i32)')
    hasError(compileErrors('fn g() { }\nfn f() -> i32 { match g() { _ => 1 } }'), 'cannot match on a void expression')
    hasError(compileErrors('fn main() { match 1 { _ => print(1) } }'), "uses effect 'Stdio' (via 'print')")
  })

  test('pattern compile errors: types, arity, duplicates, missing commas, structs, empty match', () => {
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { "x" => 1, _ => 0 } }'), 'match pattern has type str, but the value being matched has type i32')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { true => 1, _ => 0 } }'), 'match pattern has type bool, but the value being matched has type i32')
    hasError(compileErrors('enum A { X }\nenum B { Y }\nfn f(a: A) -> i32 { match a { B::Y => 1, _ => 0 } }'), 'match pattern has type B, but the value being matched has type A')
    hasError(compileErrors('enum A { X }\nfn f(a: A) -> i32 { match a { Z::Q => 1, _ => 0 } }'), "unknown enum 'Z' in match pattern")
    hasError(compileErrors('enum A { X }\nfn f(a: A) -> i32 { match a { A::Z => 1, _ => 0 } }'), "enum 'A' has no variant 'Z'")
    hasError(compileErrors('enum A { X(i32) }\nfn f(a: A) -> i32 { match a { A::X(v, w) => v, _ => 0 } }'), "variant 'X' of enum 'A' expects 1 value, found 2")
    hasError(compileErrors('enum A { X(i32) }\nfn f(a: A) -> i32 { match a { A::X => 0, _ => 1 } }'), "variant 'X' of enum 'A' expects 1 value, found 0")
    hasError(compileErrors('enum A { X(i32, i32) }\nfn f(a: A) -> i32 { match a { A::X(v, v) => v, _ => 0 } }'), "duplicate binding 'v' in match pattern")
    hasError(compileErrors('struct P { x: i32 }\nfn f(p: P) -> i32 { match p { P { x } => x, _ => 0 } }'), 'struct patterns are not supported yet; match on a field or use a wildcard')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { } }'), 'match must have at least one arm')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 0 => 1 _ => 2 } }'), "expected ',' or '}' after match arm, found '_'")
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 1 + 2 => 1, _ => 0 } }'), "expected '=>' after the match pattern, found '+'")
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { -2147483649 => 1, _ => 0 } }'), 'integer literal out of i32 range')
    hasError(compileErrors('fn f(n: i32) -> i32 { match n { 2147483648 => 1, _ => 0 } }'), 'integer literal out of i32 range')
    hasError(compileErrors('enum E { A }\nfn f(e: E) -> i32 { match e { E::A(x) => x, _ => 0 } }'), "variant 'A' of enum 'E' expects 0 values, found 1")
  })
})

// ── example ─────────────────────────────────────────────────────────────────────────────────
describe('shapes example', () => {
  test('examples/shapes.romeo output', async () => {
    const source = readFileSync(join(ROOT, 'examples', 'shapes.romeo'), 'utf8')
    const { out } = await runSource(source)
    assert.equal(out.join('\n') + '\n',
      'circle area = 12.56636\n' +
      'box area = 15\n' +
      'box is box 5x3\n' +
      'rect origin x = 1\n' +
      'after changing rect.height to 4.0, box area = 20\n' +
      'dot is dot\n')
  })
})
