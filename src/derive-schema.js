// Generate a JSON Schema string for non-generic scalar structs.
import { parseStage } from './pipeline.js'
import { isIndented } from './indent.js'

export function deriveSchema(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw parsed.errors[0]
  if (!parsed.ast.structs.length) throw new Error('No local structs found')
  const names = new Set(parsed.ast.fns.map(f => f.name))
  const indented = isIndented(source)
  const output = []
  const jsonTypes = { i32: 'integer', f64: 'number', bool: 'boolean', str: 'string' }
  for (const type of parsed.ast.structs) {
    if (type.typeParams.length || type.fields.some(field => !jsonTypes[field.type]))
      throw new Error('Schema derivation supports non-generic structs with scalar fields: ' + type.name)
    const name = 'schema_' + type.name
    if (names.has(name)) throw new Error('Generated function already exists: ' + name)
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: type.name,
      type: 'object',
      properties: Object.fromEntries(type.fields.map(field => [field.name, { type: jsonTypes[field.type] }])),
      required: type.fields.map(field => field.name),
      additionalProperties: false
    }
    const literal = JSON.stringify(JSON.stringify(schema))
    output.push(indented
      ? `def ${name}() -> str:\n    ${literal}\n`
      : `fn ${name}() -> str { ${literal} }\n`)
  }
  return source.trimEnd() + '\n\n// Generated JSON Schemas\n' + output.join('\n')
}
