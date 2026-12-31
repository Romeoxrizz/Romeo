import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile, parseStage } from './pipeline.js'
import { compileProject, hasUses } from './project.js'
import { diagnosticRecord } from './diag.js'
import { runTests } from './tooling.js'
import { runProperties } from './property-testing.js'

export { agentContext } from './agent-context.js'

export function inspectAgentFile(file) {
  const path = resolve(file), source = readFileSync(path, 'utf8')
  const imports = [...source.matchAll(/^use\s+"([a-z][a-z0-9_-]*)"/gm)].map(m => m[1])
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) return { ok: false, file: path, diagnostics: parsed.errors.map(diagnosticRecord) }
  function type(t) {
    if (t === null || t === undefined) return 'void'
    if (typeof t === 'string') return t
    if (t.kind === 'array') return '[' + type(t.elem) + '; ' + (t.len?.name ?? t.len) + ']'
    if (t.kind === 'name') return t.name + (t.args?.length ? '<' + t.args.map(type).join(', ') + '>' : '')
    return t.name ?? 'unknown'
  }
  const ast = parsed.ast
  return { ok: true, file: path, imports, functions: ast.fns.map(fn => ({
    name: fn.name, line: fn.line, params: fn.params.map(p => ({ name: p.name, type: type(p.type) })),
    returns: type(fn.ret), effects: fn.needs.map(n => n.name)
  })), types: [...ast.structs, ...ast.enums, ...ast.traits].map(t => ({
    name: t.name, kind: t.kind, line: t.line
  })) }
}

export async function verifyAgentFile(file, { seed = 1, cases = 100 } = {}) {
  if (!Number.isInteger(seed) || !Number.isInteger(cases) || cases < 1 || cases > 1000000)
    throw new Error('Expected integer seed and 1 to 1000000 cases')
  const path = resolve(file), source = readFileSync(path, 'utf8')
  const result = hasUses(source) ? compileProject(path, { sourceOverride: source }) : compile(source)
  if (!result.ok) return { ok: false, file: path, diagnostics: result.errors.map(diagnosticRecord),
    tests: [], properties: [], tested: false }
  const tests = await runTests(source, result.wasm)
  const properties = await runProperties(source, result.wasm, { seed, cases })
  return { ok: [...tests, ...properties].every(t => t.ok), file: path, diagnostics: [], tests, properties,
    tested: tests.length + properties.length > 0 }
}
