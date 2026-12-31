// Shared language intelligence for LSP and editor integrations.
import { parseStage, checkSource } from './pipeline.js'
import { compileProject, hasUses } from './project.js'
import { BUILTINS } from './checker.js'

export const keywords = ['def','fn','let','const','if','elif','else','while','for','in','return',
  'break','continue','match','struct','enum','trait','impl','needs','true','false','i32','f64','bool','str']
export function diagnosticsFor(source, file) {
  try {
    const result = file && hasUses(source)
      ? compileProject(file, { sourceOverride: source, checkOnly: true }) : checkSource(source)
    return result.errors.filter(e => !e.file || e.file === file).map(e => ({
      range: { start: { line: Math.max(0, e.line - 1), character: Math.max(0, e.col - 1) },
        end: { line: Math.max(0, e.line - 1), character: Math.max(0, e.col - 1) + 1 } },
      severity: 1, code: e.code, source: 'Romeo', message: e.message,
    }))
  } catch (error) {
    return [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: 1, source: 'Romeo', message: error.message }]
  }
}
export function symbolsFor(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// package' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) return []
  return parsed.ast.fns.map(fn => ({
    name: fn.name, line: fn.line - 1, col: fn.col - 1,
    signature: 'fn ' + fn.name + '(' + fn.params.map(p => p.name + ': ' + (typeof p.type === 'string' ? p.type : 'type')).join(', ') +
      ')' + (fn.ret ? ' -> ' + (typeof fn.ret === 'string' ? fn.ret : 'type') : ''),
  }))
}

// LSP symbol locations select the declared name. Function nodes already point
// to the name, while type declarations point to the declaration keyword.
export function documentSymbolsFor(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// package' : line).join('\n')
  const ast = parseStage(clean).ast
  if (!ast) return []
  const lines = clean.split('\n')
  const groups = [[ast.fns, 12, 'fn'], [ast.structs, 23, 'struct'],
    [ast.enums, 10, 'enum'], [ast.traits, 11, 'trait'], [ast.consts, 14, 'const']]
  const symbols = []
  for (const [nodes, kind, keyword] of groups) for (const node of nodes) {
    const line = node.line - 1
    const text = lines[line] ?? ''
    const start = keyword === 'fn' ? node.col - 1 :
      text.indexOf(node.name, node.col - 1 + keyword.length)
    if (start < 0) continue
    symbols.push({ name: node.name, kind, range: {
      start: { line, character: start }, end: { line, character: start + node.name.length },
    } })
  }
  return symbols.sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character)
}
export function wordAt(source, position) {
  const line = source.split('\n')[position.line] ?? ''
  const left = line.slice(0, position.character).match(/[A-Za-z_0-9]*$/)?.[0] ?? ''
  const right = line.slice(position.character).match(/^[A-Za-z_0-9]*/)?.[0] ?? ''
  return left + right
}
export function completions(source) {
  return [...new Set([...keywords, ...BUILTINS, ...symbolsFor(source).map(s => s.name)])]
}
