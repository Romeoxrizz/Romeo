// Generate explicit default constructors for non-generic scalar structs.
import { parseStage } from './pipeline.js'
import { isIndented } from './indent.js'

export function deriveDefault(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw parsed.errors[0]
  if (!parsed.ast.structs.length) throw new Error('No local structs found')
  const names = new Set(parsed.ast.fns.map(f => f.name))
  const indented = isIndented(source)
  const output = []
  for (const type of parsed.ast.structs) {
    if (type.typeParams.length || type.fields.some(field => !['i32', 'f64', 'bool', 'str'].includes(field.type)))
      throw new Error('Default derivation supports non-generic structs with scalar fields: ' + type.name)
    const name = 'default_' + type.name
    if (names.has(name)) throw new Error('Generated function already exists: ' + name)
    const values = type.fields.map(field => `${field.name}: ${{ i32: '0', f64: '0.0', bool: 'false', str: '""' }[field.type]}`)
    output.push(indented
      ? `def ${name}() -> ${type.name}:\n    ${type.name} { ${values.join(', ')} }\n`
      : `fn ${name}() -> ${type.name} { ${type.name} { ${values.join(', ')} } }\n`)
  }
  return source.trimEnd() + '\n\n// Generated default constructors\n' + output.join('\n')
}
