// Tests for the extracted semantic stages, the explicit compiler context, structured
// diagnostic codes and cross-stage integration. This release changes the version label only.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  compile, compileWithReport, STAGES, parseStage, checkStage, emitStage,
  VERSION, DIAGNOSTIC_CODES, classifyDiagnostic, diagnosticRecord,
  createCompilerContext, DEFAULT_TARGET,
} from '../src/index.js'
import { parse } from '../src/parser.js'
import { check } from '../src/checker.js'
import { run, formatErrors } from '../src/runner.js'
import { RomeoError } from '../src/errors.js'
import {
  SCALARS, isArray, isStruct, isEnum, typeName, sameType, compatible,
  nearest, withSuggestion, slotSize, compareBytes, satF64ToI32,
} from '../src/types.js'
import { evalConst } from '../src/const_eval.js'
import { layoutStruct, layoutEnum, alignUp } from '../src/layout.js'
import {
  findMethodCandidates, methodNamesForType, hasImpl, implKey, mangleMethodName,
} from '../src/traits.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function compileErrors(source) {
  const result = compile(source)
  assert.equal(result.ok, false, 'expected compilation to fail')
  return result.errors
}

describe('pipeline stages and contracts', () => {
  test('release version and stages are declared in order', () => {
    assert.equal(VERSION, '1.0.0')
    assert.deepEqual(STAGES.map((s) => s.name), ['lex', 'parse', 'check', 'emit'])
    for (const s of STAGES) {
      assert.ok(s.owner && s.input && s.output && s.invariant)
    }
  })

  test('compileWithReport records stages for valid programs', () => {
    const r = compileWithReport('fn main() needs { Stdio } { print(1) }')
    assert.equal(r.ok, true)
    assert.equal(r.report.length, 3)
    assert.deepEqual(r.report.map((s) => s.stage), ['lex+parse', 'check', 'emit'])
    assert.ok(r.report[2].bytes > 0)
    assert.equal(WebAssembly.validate(r.wasm), true)
  })

  test('syntax errors stop at the parse stage', () => {
    const r = compileWithReport('fn main( { }')
    assert.equal(r.ok, false)
    assert.equal(r.report.length, 1)
    assert.equal(r.report[0].stage, 'lex+parse')
    assert.equal(r.errors[0].code, 'E1001')
  })

  test('parseStage and checkStage expose typed diagnostics', () => {
    const bad = parseStage('fn main( { }')
    assert.equal(bad.ast, null)
    assert.equal(bad.errors.length, 1)
    const good = parseStage('fn main() { let x = 1 }')
    assert.deepEqual(good.errors, [])
    const checked = checkStage(good.ast)
    assert.deepEqual(checked.errors, [])
    assert.ok(checked.functions.has('main'))
    assert.ok(checked.context)
  })

  test('emitStage rejects an unresolved parameter type before codegen', () => {
    const ast = parse('fn main() { }')
    ast.fns.push({ kind: 'fn', name: 'broken', typeParams: [], params: [{ name: 'x', type: null }], ret: null, needs: [], body: { kind: 'block', stmts: [], tail: null, line: 1, col: 1 }, line: 1, col: 1 })
    assert.throws(() => emitStage(ast, []), /unresolved parameter type/)
  })
})

describe('compiler context', () => {
  test('a context owns every environment and target configuration', () => {
    const c1 = createCompilerContext()
    const c2 = createCompilerContext()
    assert.deepEqual(c1.target, DEFAULT_TARGET)
    assert.equal(c1.target.name, 'wasm32')
    for (const key of ['types', 'genericTypes', 'typeCache', 'constants']) assert.ok(c1.typeEnv[key] instanceof Map)
    for (const key of ['functions', 'genericTemplates']) assert.ok(c1.symbolEnv[key] instanceof Map)
    assert.ok(Array.isArray(c1.symbolEnv.instances))
    for (const key of ['traits', 'impls', 'implsByType']) assert.ok(c1.traitEnv[key] instanceof Map)
    assert.ok(c1.effectEnv.known.has('Stdio'))
    assert.deepEqual(c1.diagnostics, [])
    const e = new RomeoError('unknown variable \'x\'', 1, 1)
    c1.addError(e)
    assert.equal(c1.diagnostics.length, 1)
    assert.equal(c2.diagnostics.length, 0)
  })

  test('check uses the provided context and reports diagnostics into it', () => {
    const ctx = createCompilerContext({ target: { name: 'wasm32', maxGenericInstances: 8, maxTypeInstances: 8 } })
    const ast = parse('fn main() { let x = nope }')
    const r = check(ast, { context: ctx })
    assert.equal(r.context, ctx)
    assert.equal(ctx.diagnostics.length, 1)
    assert.equal(ctx.diagnostics[0].code, 'E2001')
  })
})

describe('type helpers module', () => {
  test('type names, equality, compatibility and slot size', () => {
    assert.deepEqual(SCALARS, ['i32', 'f64', 'bool', 'str'])
    const box = { kind: 'struct', name: 'Box<i32>' }
    const other = { kind: 'struct', name: 'Box<str>' }
    assert.equal(typeName(box), 'Box<i32>')
    assert.equal(typeName({ kind: 'array', elem: 'f64', len: 3 }), '[f64; 3]')
    assert.ok(isStruct(box))
    assert.ok(!isEnum(box))
    assert.ok(isArray({ kind: 'array', elem: 'i32', len: 2 }))
    assert.ok(sameType(box, { kind: 'struct', name: 'Box<i32>' }))
    assert.ok(!sameType(box, other))
    assert.ok(compatible('error', 'i32'))
    assert.equal(slotSize('f64'), 8)
    assert.equal(slotSize('i32'), 4)
  })

  test('suggestions, byte compare and saturating casts', () => {
    assert.equal(nearest('coutn', ['count', 'total']), 'count')
    assert.equal(withSuggestion('unknown x', 'zzzz', ['count']), 'unknown x')
    assert.match(withSuggestion('unknown x', 'coutn', ['count']), /did you mean 'count'\?/)
    assert.equal(compareBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3])), -1)
    assert.equal(compareBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2])), 0)
    assert.equal(satF64ToI32(1e20), 2147483647)
    assert.equal(satF64ToI32(Number.NaN), 0)
  })
})

describe('diagnostic codes module', () => {
  test('every state object has code, severity, message, location, context and suggestion', () => {
    for (const [code, text] of Object.entries(DIAGNOSTIC_CODES)) {
      assert.match(code, /^E\d{4}$/)
      assert.ok(text.length > 0)
    }
    const e = new RomeoError("unknown variable 'coutn'", 2, 5)
    assert.equal(e.code, 'E2001')
    assert.equal(e.severity, 'error')
    assert.equal(e.message, "unknown variable 'coutn'")
    assert.equal(e.line, 2)
    assert.equal(e.col, 5)
    assert.equal(e.context.stage, 'names')
    assert.equal(e.suggestion, null)
    const r = diagnosticRecord(new RomeoError("unknown variable 'coutn'; did you mean 'count'?", 2, 5))
    assert.equal(r.suggestion, 'count')
    assert.equal(r.line, 2)
    assert.equal(r.col, 5)
  })

  test('representative diagnostics map to stable codes', () => {
    const cases = [
      ["expected ')' found '{'", 'E1001'],
      ['generic instantiation limit (256) exceeded', 'E1002'],
      ["unknown variable 'x'", 'E2001'],
      ["duplicate function 'f'", 'E2002'],
      ["let 'x' is declared i32 but its value has type str", 'E3001'],
      ["trait 'Show' has no method 'shw'", 'E3002'],
      ["type parameter 'T' of 'f' must appear", 'E3003'],
      ["fn 'f' uses effect 'Stdio' (via 'print') but does not declare it", 'E4001'],
      ['match on E is not exhaustive; missing: B', 'E5001'],
      ['division by zero in constant expression', 'E6001'],
      ['something totally new', 'E0001'],
    ]
    for (const [message, code] of cases) assert.equal(classifyDiagnostic(message).code, code, message)
  })

  test('human-readable error output is unchanged', () => {
    const errors = compileErrors('fn main() { let x = nope }')
    assert.equal(errors[0].toString(), "1:21: unknown variable 'nope'")
    assert.equal(formatErrors(errors), "1:21: unknown variable 'nope'")
  })

  test('CLI --json keeps old fields and adds structured fields', () => {
    const r = spawnSync(process.execPath, ['bin/romeo', 'check', 'examples/hello.romeo', '--json'], { cwd: ROOT, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).ok, true)
    // Use a failing stdin-free temp example via node API for the error shape.
    const bad = compile("fn main() { let x = nope }")
    const rec = diagnosticRecord(bad.errors[0])
    assert.equal(rec.code, 'E2001')
    assert.equal(rec.severity, 'error')
    assert.equal(rec.line, 1)
    assert.equal(rec.col, 21)
    assert.equal(rec.message, "unknown variable 'nope'")
    assert.deepEqual(Object.keys(rec), ['code', 'severity', 'message', 'line', 'col', 'context', 'suggestion'])
  })
})

describe('constant evaluation module', () => {
  const evalExpr = (source) => {
    const ast = parse('const X = ' + source + '\nfn main() { }')
    const errs = []
    const env = { constants: new Map(), resolveType: (t) => (typeof t === 'string' ? t : 'error'), err: (node, m) => errs.push(`${node.line}:${node.col}: ${m}`) }
    const v = evalConst(ast.consts[0].init, env)
    return { v, errs }
  }

  test('folds arithmetic, strings and casts', () => {
    assert.deepEqual(evalExpr('1 + 2 * 3').v, { type: 'i32', value: 7 })
    assert.deepEqual(evalExpr('"a" + "b"').v, { type: 'str', value: 'ab' })
    assert.deepEqual(evalExpr('len("abcd")').v, { type: 'i32', value: 4 })
    assert.deepEqual(evalExpr('7 as f64').v, { type: 'f64', value: 7 })
    assert.deepEqual(evalExpr('2.5 as i32').v, { type: 'i32', value: 2 })
  })

  test('reports constant errors', () => {
    assert.ok(evalExpr('1 / 0').errs[0].includes('division by zero'))
    assert.ok(evalExpr('-2147483648 / -1').errs[0].includes('integer overflow'))
    assert.ok(evalExpr('to_str(1)').errs[0].includes('cannot be used in a constant expression'))
  })
})

describe('layout module', () => {
  const analyze = (kind, items) => {
    const errors = []
    const env = { resolveType: (t) => t, error: (n, m) => errors.push(m) }
    const shell = kind === 'struct'
      ? { kind: 'struct', name: kind === 'struct' ? 'S' : 'E', def: { fields: items, line: 1, col: 1 }, fields: [], fieldMap: new Map(), size: 0 }
      : { kind: 'enum', name: 'E', def: { variants: items, line: 1, col: 1 }, variants: [], variantMap: new Map(), size: 0 }
    return { shell, errors, env }
  }

  test('struct fields align to 4/8 bytes and objects are at least 8 bytes', () => {
    assert.equal(alignUp(5, 8), 8)
    const { shell, errors, env } = analyze('struct', [
      { name: 'a', type: 'i32', line: 1, col: 1 }, { name: 'b', type: 'f64', line: 1, col: 1 }, { name: 'c', type: 'i32', line: 1, col: 1 },
    ])
    layoutStruct(shell, null, env)
    assert.deepEqual(shell.fields.map((f) => [f.name, f.offset]), [['a', 0], ['b', 8], ['c', 16]])
    assert.equal(shell.size, 24)
    assert.deepEqual(errors, [])
  })

  test('duplicate struct fields are reported; enum variants get tag and aligned offsets', () => {
    const dup = analyze('struct', [{ name: 'a', type: 'i32', line: 1, col: 1 }, { name: 'a', type: 'i32', line: 1, col: 1 }])
    layoutStruct(dup.shell, null, dup.env)
    assert.ok(dup.errors[0].includes("duplicate field 'a'"))
    const en = analyze('enum', [
      { name: 'A', line: 1, col: 1, fields: [] },
      { name: 'B', line: 1, col: 1, fields: ['i32', 'f64'] },
    ])
    layoutEnum(en.shell, null, en.env)
    assert.equal(en.shell.variants[0].tag, 0)
    assert.equal(en.shell.variants[1].tag, 1)
    assert.deepEqual(en.shell.variants[1].offsets, [8, 16])
    assert.equal(en.shell.size, 24)
  })
})

describe('trait helper module', () => {
  test('lookup, mangle and impl index helpers', () => {
    const impls = new Map([[implKey('Show', 'i32'), { trait: 'Show', typeKey: 'i32', methods: new Map() }]])
    assert.ok(hasImpl(impls, 'Show', 'i32'))
    assert.ok(!hasImpl(impls, 'Show', 'str'))
    assert.equal(mangleMethodName('Show', 'i32', 'show'), '$Show$i32$show')
    const implsByType = new Map([['i32', new Map([['show', [{ trait: 'Show' }]]])]])
    assert.deepEqual(findMethodCandidates(implsByType, 'i32', 'show'), [{ trait: 'Show' }])
    assert.deepEqual(findMethodCandidates(implsByType, 'i32', 'nope'), [])
    assert.deepEqual(methodNamesForType(implsByType, 'i32'), ['show'])
    assert.deepEqual(methodNamesForType(implsByType, 'str'), [])
  })
})

describe('cross-stage integration after the refactor', () => {
  test('generics, traits, effects and recursive types still work together', async () => {
    const source = `
      enum List<T> { Nil, Cons(T, List<T>) }
      trait Show { fn show(self) -> str }
      impl Show for i32 { fn show(self) -> str { to_str(self) } }
      impl Show for str { fn show(self) -> str { self } }
      fn join_show<T: Show>(a: T, b: T) -> str { a.show() + "," + b.show() }
      fn total(xs: List<i32>) -> i32 { match xs { List::Nil => 0, List::Cons(h, t) => h + total(t) } }
      fn main() needs { Stdio } {
        print(join_show(4, 5))
        print(join_show("a", "b"))
        print(total(List::Cons(1, List::Cons(2, List::<i32>::Nil))))
      }
    `
    const r = compileWithReport(source)
    assert.equal(r.ok, true, formatErrors(r.errors))
    const out = []
    await run(r.wasm, { print: (v) => out.push(v) })
    assert.deepEqual(out, ['4,5', 'a,b', '3'])
  })

  test('recursive generic type depth cap is still reported with a limit code', () => {
    const errors = compileErrors(`
      enum Weird<T> { Nil, Next(Weird<Box<T>>) }
      struct Box<T> { value: T }
      fn main() { let x: Weird<i32> = Weird::<i32>::Nil }
    `)
    assert.ok(errors.some((e) => /generic type instantiation limit/.test(e.message)), errors.map((e) => e.message).join('\n'))
    assert.ok(errors.some((e) => e.code === 'E1002'), 'expected a limit diagnostic code')
  })

  test('error positions and codes survive generics, traits and effects', () => {
    const generic = compileErrors('fn id<T>(x: T) -> T { x }\nfn main() { let s: str = id(1) }')[0]
    assert.equal(generic.line, 2)
    assert.ok(generic.col > 0)
    assert.equal(generic.code, 'E3001')
    const trait = compileErrors('trait T { fn f(self) -> i32 }\nfn main() { let x = 1.f() }')[0]
    assert.equal(trait.code, 'E3002')
    const effect = compileErrors('fn main() { print(1) }')[0]
    assert.equal(effect.code, 'E4001')
    assert.equal(effect.line, 1)
  })
})
