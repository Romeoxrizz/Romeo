// Romeo compilation pipeline: explicit stage contracts and orchestration.
// Each stage has a documented input/output and preserves existing behavior exactly.
import { RomeoError } from './errors.js'
import { parse } from './parser.js'
import { check } from './checker.js'
import { emitWasm } from './wasm.js'
import { createCompilerContext } from './context.js'

// Machine-readable description of the current stages. Kept in sync with
// docs/ROMEO_COMPILER_STAGES.md; tests assert the order and ownership.
export const STAGES = Object.freeze([
  { name: 'lex', owner: 'src/lexer.js', input: 'source text', output: 'tokens', invariant: 'every token has line/col; bad characters fail' },
  { name: 'parse', owner: 'src/parser.js', input: 'tokens', output: 'raw AST', invariant: 'no name or type resolution; positions on nodes' },
  { name: 'check', owner: 'src/checker.js', input: 'raw AST', output: 'annotated AST + instances + diagnostics', invariant: 'all names/types/effects/traits valid or errors returned' },
  { name: 'emit', owner: 'src/wasm.js', input: 'concrete annotated AST', output: 'Wasm bytes', invariant: 'module validates with WebAssembly.validate' },
])

export function parseStage(source) {
  try {
    return { ast: parse(source), errors: [] }
  } catch (e) {
    if (e instanceof RomeoError) return { ast: null, errors: [e] }
    throw e
  }
}

export function checkStage(ast, options = {}) {
  const context = options.context ?? createCompilerContext(options)
  const result = check(ast, { context })
  return { ...result, context }
}

export function emitStage(ast, instances) {
  // Generic templates are never emitted: only concrete declarations, impl methods and
  // monomorphised instances. This guard rejects an unresolved declaration before codegen.
  const concrete = ast.fns.filter((fn) => (fn.typeParams ?? []).length === 0)
  const implFns = (ast.impls ?? []).flatMap((impl) => impl.methods).filter((fn) => (fn.typeParams ?? []).length === 0)
  const fns = [...concrete, ...implFns, ...instances]
  for (const fn of fns) {
    for (const p of fn.params ?? []) {
      if (!p.type || typeof p.type === 'undefined') {
        throw new RomeoError(`internal: function '${fn.name}' has an unresolved parameter type`, fn.line, fn.col, { code: 'E0001', context: { stage: 'emit' } })
      }
    }
  }
  const wasm = emitWasm({ ...ast, fns })
  if (typeof WebAssembly !== 'undefined' && typeof WebAssembly.validate === 'function' && !WebAssembly.validate(wasm)) {
    throw new RomeoError('internal: generated WebAssembly failed validation', 0, 0, { code: 'E0001', context: { stage: 'emit' } })
  }
  return wasm
}

// Check source without generating or validating a WebAssembly module.
export function checkSource(source, options = {}) {
  const parsed = parseStage(source)
  if (parsed.errors.length > 0) return { ok: false, errors: parsed.errors }
  const checked = checkStage(parsed.ast, options)
  return { ok: checked.errors.length === 0, errors: checked.errors }
}

// Compile source to a Wasm module. Result shape is unchanged from 0.5.0:
// { ok: true, wasm, errors: [] } or { ok: false, wasm: null, errors }.
export function compile(source, options = {}) {
  const parsed = parseStage(source)
  if (parsed.errors.length > 0) return { ok: false, wasm: null, errors: parsed.errors }
  const checked = checkStage(parsed.ast, options)
  if (checked.errors.length > 0) return { ok: false, wasm: null, errors: checked.errors }
  return { ok: true, wasm: emitStage(parsed.ast, checked.instances), errors: [] }
}

// Same compilation, plus a report of the stages that ran (for tooling and tests).
export function compileWithReport(source, options = {}) {
  const report = []
  const parsed = parseStage(source)
  report.push({ stage: 'lex+parse', ok: parsed.errors.length === 0, diagnostics: parsed.errors.length })
  if (parsed.errors.length > 0) return { ok: false, wasm: null, errors: parsed.errors, report }
  const checked = checkStage(parsed.ast, options)
  report.push({ stage: 'check', ok: checked.errors.length === 0, diagnostics: checked.errors.length })
  if (checked.errors.length > 0) return { ok: false, wasm: null, errors: checked.errors, report }
  const wasm = emitStage(parsed.ast, checked.instances)
  report.push({ stage: 'emit', ok: true, bytes: wasm.byteLength })
  return { ok: true, wasm, errors: [], report }
}
