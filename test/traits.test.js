// Romeo 0.5 tests: traits, impl blocks, generic bounds and static method dispatch.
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

const SHAPE = `
  trait Shape {
    fn area(self) -> f64
    fn name(self) -> str
  }
  struct Circle { r: f64 }
  struct Rect { w: f64, h: f64 }
  impl Shape for Circle {
    fn area(self) -> f64 { 3.0 * self.r * self.r }
    fn name(self) -> str { "circle" }
  }
  impl Shape for Rect {
    fn area(self) -> f64 { self.w * self.h }
    fn name(self) -> str { "rect" }
  }
`

describe('traits and impl blocks', () => {
  test('methods dispatch on the receiver type at compile time', async () => {
    const { out } = await runSource(`${SHAPE}
      fn main() needs { Stdio } {
        let c = Circle { r: 2.0 }
        let r = Rect { w: 3.0, h: 4.0 }
        print(c.area())
        print(r.area())
        print(c.name())
        print(r.name())
      }
    `)
    assert.deepEqual(out, ['12', '12', 'circle', 'rect'])
  })

  test('methods take extra arguments and can be called on primitives', async () => {
    const { out } = await runSource(`
      trait Math {
        fn add(self, n: i32) -> i32
        fn label(self) -> str
      }
      impl Math for i32 {
        fn add(self, n: i32) -> i32 { self + n }
        fn label(self) -> str { "int" }
      }
      fn main() needs { Stdio } {
        let x = 40
        print(x.add(2))
        print(5.add(7))
        print(x.label())
      }
    `)
    assert.deepEqual(out, ['42', '12', 'int'])
  })

  test('impl methods can call other methods on self', async () => {
    const { out } = await runSource(`
      trait Label {
        fn tag(self) -> str
        fn shout(self) -> str
      }
      struct P { name: str }
      impl Label for P {
        fn tag(self) -> str { "[" + self.name + "]" }
        fn shout(self) -> str { self.tag() + "!" }
      }
      fn main() needs { Stdio } { print(P { name: "x" }.shout()) }
    `)
    assert.deepEqual(out, ['[x]!'])
  })
})

describe('generic bounds', () => {
  test('generic function constrained by a trait works for several types', async () => {
    const { out } = await runSource(`${SHAPE}
      trait Show { fn show(self) -> str }
      impl Show for i32 { fn show(self) -> str { "int " + to_str(self) } }
      impl Show for Circle { fn show(self) -> str { self.name() } }
      fn describe<T: Show>(value: T) -> str { "value: " + value.show() }
      fn main() needs { Stdio } {
        print(describe(7))
        print(describe(Circle { r: 1.0 }))
      }
    `)
    assert.deepEqual(out, ['value: int 7', 'value: circle'])
  })

  test('multiple bounds and generic types as arguments', async () => {
    const { out } = await runSource(`
      struct Box<T> { value: T }
      trait Show { fn show(self) -> str }
      trait Twice { fn twice(self) -> i32 }
      impl Show for Box<i32> { fn show(self) -> str { "box " + to_str(self.value) } }
      impl Twice for Box<i32> { fn twice(self) -> i32 { self.value * 2 } }
      fn render<T: Show + Twice>(x: T) -> str { to_str(x.twice()) + " " + x.show() }
      fn main() needs { Stdio } {
        print(render(Box { value: 21 }))
      }
    `)
    assert.deepEqual(out, ['42 box 21'])
  })

  test('a missing impl is rejected at the call site', () => {
    const errors = compileErrors(`${SHAPE}
      trait Show { fn show(self) -> str }
      fn describe<T: Show>(value: T) -> str { value.show() }
      fn main() { let s = describe(Circle { r: 1.0 }) }
    `)
    hasError(errors, "type 'Circle' does not implement trait 'Show' (required by type parameter 'T' of 'describe')")
  })

  test('unknown, duplicate and self-shadowing bounds are rejected', () => {
    hasError(compileErrors('fn f<T: Nope>(x: T) -> T { x }\nfn main() { }'), "unknown trait 'Nope' in bound of type parameter 'T'")
    hasError(compileErrors('trait Show { fn show(self) -> str }\nfn f<T: Show + Show>(x: T) -> T { x }\nfn main() { }'), "duplicate bound 'Show' on type parameter 'T'")
  })

  test('a generic function may require an effect used by an impl method', async () => {
    const { out } = await runSource(`
      trait Say { fn say(self) -> i32 }
      impl Say for i32 {
        fn say(self) -> i32 needs { Stdio } {
          print(self)
          self
        }
      }
      fn announce<T: Say>(x: T) -> i32 needs { Stdio } { x.say() }
      fn main() needs { Stdio } { print(announce(5)) }
    `)
    assert.deepEqual(out, ['5', '5'])
    const errors = compileErrors(`
      trait Say { fn say(self) -> i32 }
      impl Say for i32 {
        fn say(self) -> i32 needs { Stdio } {
          print(self)
          self
        }
      }
      fn announce<T: Say>(x: T) -> i32 { x.say() }
      fn main() needs { Stdio } { print(announce(5)) }
    `)
    hasError(errors, "uses effect 'Stdio'")
  })
})

describe('trait and impl diagnostics', () => {
  test('impl must match the trait signature exactly', () => {
    hasError(compileErrors('trait Show { fn show(self) -> str }\nstruct P { x: i32 }\nimpl Show for P { fn show(self) -> i32 { self.x } }\nfn main() { }'), "method 'show' of impl 'Show for P' returns i32, but trait 'Show' declares str")
    hasError(compileErrors('trait Show { fn show(self) -> str }\nstruct P { x: i32 }\nimpl Show for P { fn show(self, n: i32) -> str { "x" } }\nfn main() { }'), "method 'show' of impl 'Show for P' expects 1 parameter (including self), found 2")
    hasError(compileErrors('trait Show { fn show(self) -> str }\nstruct P { x: i32 }\nimpl Show for P { fn show(self) -> str { "x" } fn show(self) -> str { "y" } }\nfn main() { }'), "duplicate method 'show' in impl of 'Show' for 'P'")
  })

  test('missing and extra methods are reported', () => {
    hasError(compileErrors('trait Shape { fn area(self) -> f64\n fn name(self) -> str }\nstruct P { x: i32 }\nimpl Shape for P { fn area(self) -> f64 { 1.0 } }\nfn main() { }'), "impl of trait 'Shape' for 'P' is missing method 'name'")
    hasError(compileErrors('trait Shape { fn area(self) -> f64 }\nstruct P { x: i32 }\nimpl Shape for P { fn area(self) -> f64 { 1.0 } fn extra(self) -> i32 { 1 } }\nfn main() { }'), "trait 'Shape' has no method 'extra'")
  })

  test('duplicate traits, duplicate impls and unknown names are rejected', () => {
    hasError(compileErrors('trait T { }\ntrait T { }\nfn main() { }'), "duplicate trait 'T'")
    hasError(compileErrors('struct P { x: i32 }\ntrait T { }\nfn main() { }'.replace('trait T { }', 'trait T { }\nimpl T for P { }\nimpl T for P { }')), "duplicate impl of trait 'T' for type 'P'")
    hasError(compileErrors('struct P { x: i32 }\nimpl Nope for P { }\nfn main() { }'), "unknown trait 'Nope'")
    hasError(compileErrors('trait T { fn f(self) -> i32 }\nimpl T for Missing { fn f(self) -> i32 { 1 } }\nfn main() { }'), "unknown type 'Missing'")
    hasError(compileErrors('struct T { x: i32 }\ntrait T { }\nfn main() { }'), "trait 'T' conflicts with a type of the same name")
  })

  test('method call errors: unknown method, ambiguity and wrong arguments', () => {
    const unknown = compileErrors('struct P { x: i32 }\ntrait Show { fn show(self) -> str }\nimpl Show for P { fn show(self) -> str { "p" } }\nfn main() { let p = P { x: 1 }\n let s = p.shw() }')
    hasError(unknown, "type 'P' has no method 'shw'; did you mean 'show'?")
    const ambiguous = compileErrors('struct P { x: i32 }\ntrait A { fn f(self) -> i32 }\ntrait B { fn f(self) -> i32 }\nimpl A for P { fn f(self) -> i32 { 1 } }\nimpl B for P { fn f(self) -> i32 { 2 } }\nfn main() { let p = P { x: 1 }\n let n = p.f() }')
    hasError(ambiguous, "method 'f' is ambiguous for type 'P'; implemented by traits 'A' and 'B'")
    const badArgs = compileErrors('trait Add { fn add(self, n: i32) -> i32 }\nimpl Add for i32 { fn add(self, n: i32) -> i32 { self + n } }\nfn main() { let x = 1.add("two") }')
    hasError(badArgs, "argument 1 of method 'add' must be i32, found str")
    const arity = compileErrors('trait Add { fn add(self, n: i32) -> i32 }\nimpl Add for i32 { fn add(self, n: i32) -> i32 { self + n } }\nfn main() { let x = 1.add() }')
    hasError(arity, "method 'add' expects 1 argument besides self, found 0")
    const noMethods = compileErrors('fn main() { let x = 1.foo() }')
    hasError(noMethods, "type 'i32' has no method 'foo'")
  })

  test('trait and impl methods must start with self', () => {
    hasError(compileErrors('trait T { fn f(x: i32) -> i32 }\nfn main() { }'), "must start with a 'self' parameter")
    hasError(compileErrors('trait T { fn f(self) -> i32 }\nimpl T for i32 { fn f(x: i32) -> i32 { x } }\nfn main() { }'), "method 'f' must start with a 'self' parameter")
  })

  test('unsupported trait features give clear errors', () => {
    hasError(compileErrors('trait T<A> { fn f(self) -> i32 }\nfn main() { }'), 'generic traits are not supported yet')
    hasError(compileErrors('trait T { fn f<A>(self) -> i32 }\nfn main() { }'), 'generic methods are not supported')
    hasError(compileErrors('trait T { fn f(self) -> i32 { 1 } }\nfn main() { }'), "declares a signature only")
    hasError(compileErrors('trait T { fn f(self) needs { Stdio } -> i32 }\nfn main() { }'), 'cannot declare needs')
    hasError(compileErrors('trait T { fn f(self) -> i32 }\nstruct P { x: i32 }\nimpl T for P { }\nfn main() { }'), "missing method 'f'")
  })

  test('a value-returning method call cannot be the tail of a void function', () => {
    const errors = compileErrors(`${SHAPE}
      fn main() { let c = Circle { r: 1.0 }\n c.area() }
    `)
    hasError(errors, "fn 'main' returns nothing, but its body produces f64")
  })

  test('self can be used in impl bodies for field access and mutation', async () => {
    const { out } = await runSource(`
      struct Counter { value: i32 }
      trait Inc { fn bump(self) -> i32 }
      impl Inc for Counter { fn bump(self) -> i32 { self.value = self.value + 1\n self.value } }
      fn main() needs { Stdio } {
        let c = Counter { value: 9 }
        print(c.bump())
        print(c.value)
      }
    `)
    assert.deepEqual(out, ['10', '10'])
  })
})
