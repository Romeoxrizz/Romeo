// Generate JSON codecs for structs with scalar fields.
import { parseStage } from './pipeline.js'
import { isIndented } from './indent.js'

export function deriveJson(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw parsed.errors[0]
  if (!parsed.ast.structs.length) throw new Error('No local structs found')
  const names = new Set(parsed.ast.fns.map(f => f.name))
  const generated = []
  const indent = isIndented(source)
  const fn = (name, params, ret, expr) => indent
    ? 'def ' + name + '(' + params + ') -> ' + ret + ':\n    ' + expr + '\n'
    : 'fn ' + name + '(' + params + ') -> ' + ret + ' {\n  ' + expr + '\n}\n'
  for (const s of parsed.ast.structs) {
    if (s.typeParams.length || s.fields.some(f => !['i32','f64','bool','str'].includes(f.type)))
      throw new Error('JSON derivation supports non-generic structs with scalar fields: ' + s.name)
    const encode = 'json_encode_' + s.name, decode = 'json_decode_' + s.name
    if (names.has(encode) || names.has(decode)) throw new Error('Generated function already exists: ' + s.name)
    const parts = ['"{"']
    s.fields.forEach((f, i) => {
      if (i) parts.push('","')
      parts.push('json_quote(' + JSON.stringify(f.name) + ')', '":"',
        (f.type === 'str' ? 'json_quote' : 'to_str') + '(value.' + f.name + ')')
    })
    parts.push('"}"')
    generated.push(fn(encode, 'value: ' + s.name, 'str', parts.join(' + ')))
    const fields = s.fields.map(f => {
      const parse = { i32: 'parse_i32', f64: 'parse_f64', bool: 'parse_bool', str: 'json_unquote' }[f.type]
      return f.name + ': ' + parse + '(json_get(text, ' + JSON.stringify(f.name) + '))'
    })
    generated.push(fn(decode, 'text: str', s.name, s.name + ' { ' + fields.join(', ') + ' }'))
  }
  return source.trimEnd() + '\n\n// Generated JSON codecs\n' + generated.join('\n')
}
