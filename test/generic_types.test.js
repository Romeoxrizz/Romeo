// Romeo 0.5 tests: generic structs and enums (monomorphised), expected-type inference
// for constructors, recursive generic types and their diagnostics.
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

// ── generic structs ──────────────────────────────────────────────────────────────────────────
describe('generic structs', () => {
  test('inference from field values and one layout per concrete type', async () => {
    const { out } = await runSource(`
      struct Box<T> { value: T }
      struct Pair<A, B> { first: A, second: B }
      fn main() needs { Stdio } {
        let a = Box { value: 42 }
        print(a.value)
        let b = Box { value: 2.5 }
        print(b.value)
        let c = Box { value: "text" }
        print(c.value)
        let p = Pair { first: 1, second: "one" }
        print(p.first)
        print(p.second)
      }
    `)
    assert.deepEqual(out, ['42', '2.5', 'text', '1', 'one'])
  })

  test('field assignment, reference semantics and nested generic arguments', async () => {
    const { out } = await runSource(`
      struct Box<T> { value: T }
      struct Wrap<T> { inner: Box<T>, count: i32 }
      enum Option<T> { None, Some(T) }
      fn main() needs { Stdio } {
        let b: Box<Option<i32>> = Box { value: Option::Some(9) }
        match b.value { Option::Some(v) => print(v), Option::None => print(0) }
        let w = Wrap { inner: Box { value: 3 }, count: 1 }
        let alias = w.inner
        alias.value = 7
        print(w.inner.value)
        print(w.count)
      }
    `)
    assert.deepEqual(out, ['9', '7', '1'])
  })

  test('struct literal field/type errors are precise', () => {
    hasError(compileErrors('struct Two<T> { a: T, b: T }\nfn main() { let x = Two { a: 1, b: "s" } }\n'), "field 'b' of 'Two' must be i32, found str")
    hasError(compileErrors('struct Box<T> { value: T }\nfn main() { let b = Box { } }\n'), "missing field 'value' in 'Box' literal")
    hasError(compileErrors('struct Box<T> { value: T }\nfn main() { let b = Box { value: 1, extra: 2 } }\n'), "struct 'Box' has no field 'extra'")
    hasError(compileErrors('struct Box<T> { value: T }\nfn main() { let b: Box<str> = Box { value: 1 } }\n'), "let 'b' is declared Box<str> but its value has type Box<i32>")
  })

  test('generic function can build and return a generic struct', async () => {
    const { out } = await runSource(`
      struct Box<T> { value: T }
      fn wrap<T>(x: T) -> Box<T> { Box { value: x } }
      fn main() needs { Stdio } {
        print(wrap(5).value)
        print(wrap("s").value)
      }
    `)
    assert.deepEqual(out, ['5', 's'])
  })
})

// ── generic enums ────────────────────────────────────────────────────────────────────────────
describe('generic enums (Option, Result and user enums)', () => {
  test('payload inference and matching for Option-like enums', async () => {
    const { out } = await runSource(`
      enum Option<T> { None, Some(T) }
      fn unwrap_or<T>(opt: Option<T>, fallback: T) -> T {
        match opt { Option::Some(v) => v, Option::None => fallback }
      }
      fn main() needs { Stdio } {
        let some = Option::Some(10)
        let none = Option::<i32>::None
        print(unwrap_or(some, 0))
        print(unwrap_or(none, -1))
        print(unwrap_or(Option::Some("x"), "y"))
      }
    `)
    assert.deepEqual(out, ['10', '-1', 'x'])
  })

  test('nullary variants infer their type from annotations, assignments and returns', async () => {
    const { out } = await runSource(`
      enum Option<T> { None, Some(T) }
      fn none<T>() -> Option<T> { Option::None }
      fn pick(flag: bool) -> Option<i32> {
        if flag { Option::Some(1) } else { Option::None }
      }
      fn main() needs { Stdio } {
        let a: Option<i32> = Option::None
        let b: Option<i32> = none()
        a = Option::Some(4)
        match a { Option::Some(v) => print(v), Option::None => print(0) }
        match b { Option::Some(v) => print(v), Option::None => print("b none") }
        match pick(true) { Option::Some(v) => print(v), Option::None => print(0) }
        match pick(false) { Option::Some(v) => print(v), Option::None => print("p none") }
      }
    `)
    assert.deepEqual(out, ['4', 'b none', '1', 'p none'])
  })

  test('Result-style enum with explicit type arguments and return-type inference', async () => {
    const { out } = await runSource(`
      enum Result<T, E> { Ok(T), Err(E) }
      fn div(a: i32, b: i32) -> Result<i32, str> {
        if b == 0 { Result::Err("divide by zero") } else { Result::Ok(a / b) }
      }
      fn parse_pos(n: i32) -> Result<i32, str> {
        if n > 0 { Result::Ok(n) } else { Result::<i32, str>::Err("not positive") }
      }
      fn main() needs { Stdio } {
        match div(10, 2) { Result::Ok(v) => print(v), Result::Err(e) => print(e) }
        match div(1, 0) { Result::Ok(v) => print(v), Result::Err(e) => print(e) }
        match parse_pos(-5) { Result::Ok(v) => print(v), Result::Err(e) => print(e) }
      }
    `)
    assert.deepEqual(out, ['5', 'divide by zero', 'not positive'])
  })

  test('generic enums inside arrays and structs use the expected type', async () => {
    const { out } = await runSource(`
      enum Option<T> { None, Some(T) }
      struct Wrap { inner: Option<i32> }
      fn main() needs { Stdio } {
        let xs: [Option<i32>; 2] = [Option::Some(1), Option::None]
        let ys = [Option::Some(2), Option::Some(3)]
        let w = Wrap { inner: Option::None }
        match xs[1] { Option::Some(v) => print(v), Option::None => print("xs none") }
        match ys[1] { Option::Some(v) => print(v), Option::None => print(0) }
        match w.inner { Option::Some(v) => print(v), Option::None => print("w none") }
      }
    `)
    assert.deepEqual(out, ['xs none', '3', 'w none'])
  })

  test('recursive generic types: linked list and tree', async () => {
    const { out } = await runSource(`
      enum List<T> { Nil, Cons(T, List<T>) }
      enum Tree<T> { Leaf(T), Node(Tree<T>, Tree<T>) }
      fn sum_list<T>(xs: List<T>, zero: T) -> T {
        match xs {
          List::Nil => zero,
          List::Cons(head, tail) => head + sum_list(tail, zero),
        }
      }
      fn sum_tree(t: Tree<i32>) -> i32 {
        match t {
          Tree::Leaf(v) => v,
          Tree::Node(l, r) => sum_tree(l) + sum_tree(r),
        }
      }
      fn main() needs { Stdio } {
        let ints = List::Cons(1, List::Cons(2, List::Cons(3, List::<i32>::Nil)))
        print(sum_list(ints, 0))
        let words = List::Cons("a", List::Cons("b", List::<str>::Nil))
        print(sum_list(words, ""))
        let t = Tree::Node(Tree::Leaf(1), Tree::Node(Tree::Leaf(2), Tree::Leaf(3)))
        print(sum_tree(t))
      }
    `)
    assert.deepEqual(out, ['6', 'ab', '6'])
  })

  test('pattern type mismatches and exhaustiveness are reported', () => {
    const mism = compileErrors('enum Option<T> { None, Some(T) }\nfn main() { let x = 5\n match x { Option::Some(v) => print(v), Option::None => print(0) } }\n')
    hasError(mism, "enum pattern 'Option::Some' needs a value of type Option<...>, but the value being matched has type i32")
    const nonEx = compileErrors('enum Option<T> { None, Some(T) }\nfn main() needs { Stdio } { let x = Option::Some(1)\n match x { Option::Some(v) => print(v) } }\n')
    hasError(nonEx, "match on Option<i32> is not exhaustive; missing: None")
  })

  test('inference conflicts use the concrete parameter type', () => {
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nfn f(o: Option<i32>) -> i32 { match o { Option::Some(v) => v, Option::None => 0 } }\nfn main() { let a = f(Option::Some("s")) }\n'), "argument 1 of 'f' must be Option<i32>, found Option<str>")
    hasError(compileErrors('enum Result<T, E> { Ok(T), Err(E) }\nfn main() { let a = Result::Ok("x") }\n'), "cannot infer type parameter 'E' for 'Result::Ok'")
  })

  test('generic struct and enum declarations are validated', () => {
    hasError(compileErrors('struct Bad<T> { x: i32 }\nfn main() { }\n'), "type parameter 'T' of struct 'Bad' must appear in at least one field type")
    hasError(compileErrors('enum Empty<T> { A }\nfn main() { }\n'), "type parameter 'T' of enum 'Empty' must appear in at least one variant field type")
    hasError(compileErrors('struct P<T, T> { a: T }\nfn main() { }\n'), "duplicate type parameter 'T'")
    hasError(compileErrors('struct T { x: i32 }\nstruct Box<T> { value: T }\nfn main() { }\n'), "type parameter 'T' shadows a declared type; rename it")
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nstruct Option { x: i32 }\nfn main() { }\n'), "duplicate type 'Option'")
  })

  test('type argument count and misuse are rejected', () => {
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nfn main() { let x: Option<i32, i32> = Option::<i32, i32>::None }\n'), "type 'Option' expects 1 type argument, found 2")
    hasError(compileErrors('struct P { x: i32 }\nfn main() { let y: P<i32> = P { x: 1 } }\n'), "type 'P' is not generic and takes no type arguments")
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nenum E { A }\nfn main() { let x = E::<i32>::A }\n'), "'E' is not generic and takes no type arguments")
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nfn main() { let x: Option<i32> = Option::None\n let y: Option<str> = x }\n'), "let 'y' is declared Option<str> but its value has type Option<i32>")
    hasError(compileErrors('struct Box<T> { value: T }\nfn main() { let b = Box { value: 1 }\n let s: str = b.value }\n'), "let 's' is declared str but its value has type i32")
  })

  test('nullary generic variant without context reports how to fix it', () => {
    hasError(compileErrors('enum Option<T> { None, Some(T) }\nfn main() { let x = Option::None }\n'), "cannot infer type parameter 'T' for 'Option::None'; add a type annotation or write Option::<...>::None")
  })
})
