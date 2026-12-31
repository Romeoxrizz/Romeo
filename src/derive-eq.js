// Generate structural equality trait implementations for scalar-field structs.
import { parseStage } from './pipeline.js'
import { isIndented } from './indent.js'

export function deriveEq(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw parsed.errors[0]
  if (!parsed.ast.structs.length) throw new Error('No local structs found')
  const indent = isIndented(source)
  const supported = new Set(['i32', 'f64', 'bool', 'str'])
  const generated = []
  for (const s of parsed.ast.structs) {
    if (s.typeParams.length || s.fields.some(field => !supported.has(field.type))) {
      throw new Error('Eq derivation supports non-generic structs with scalar fields: ' + s.name)
    }
    const clauses = s.fields.map(field => 'self.' + field.name + ' == other.' + field.name)
    const body = clauses.length ? clauses.join(' && ') : 'true'
    generated.push(indent
      ? 'def eq_' + s.name + '(a: ' + s.name + ', b: ' + s.name + ') -> bool:\n    ' +
        clauses.map(field => field.replaceAll('self.', 'a.').replaceAll('other.', 'b.')).join(' && ') +
        (clauses.length ? '' : 'true') + '\n'
      : 'fn eq_' + s.name + '(a: ' + s.name + ', b: ' + s.name + ') -> bool { ' +
        clauses.map(field => field.replaceAll('self.', 'a.').replaceAll('other.', 'b.')).join(' && ') +
        (clauses.length ? '' : 'true') + ' }\n')
  }
  return source.trimEnd() + '\n\n// Generated structural equality helpers\n' + generated.join('\n')
}
