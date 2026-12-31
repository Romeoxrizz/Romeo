// Optional indentation syntax. Virtual braces retain source positions.
import { lex } from './lexer.js'
import { RomeoError } from './errors.js'

export function isIndented(source) {
  return /^#!romeo indent(?:\r?\n|$)/.test(source) ||
    /^def\s+[A-Za-z_]\w*\s*(?:<[^>]*>\s*)?\(/m.test(source)
}

// Replace Python comments outside quoted strings with Romeo comments.
function prepare(source) {
  return source.split('\n').map((line, index) => {
    if (index === 0 && /^#!romeo indent\r?$/.test(line)) return '//' + line.slice(2)
    let quote = null
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (quote) {
        if (c === '\\') i++
        else if (c === quote) quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === '#') return line.slice(0, i) + '//' + line.slice(i + 1)
      else if (c === '/' && line[i + 1] === '/') break
    }
    return line
  }).join('\n')
}

export function lexIndented(source) {
  const lines = source.split('\n')
  const tokens = lex(prepare(source), { singleQuotes: true })
  const eof = tokens.pop()
  const byLine = new Map()
  for (const token of tokens) {
    if (!byLine.has(token.line)) byLine.set(token.line, [])
    byLine.get(token.line).push(token)
  }
  const result = []
  const indents = [0]
  let pending = false
  let depth = 0
  const op = (value, t) => ({ type: 'op', value, line: t.line, col: t.col })
  const kw = (value, t) => ({ type: 'kw', value, line: t.line, col: t.col })
  const words = { def: 'fn', True: 'true', False: 'false' }
  const operators = { and: '&&', or: '||', not: '!' }
  for (const [line, original] of byLine) {
    let row = original
    // Translate a single-line Python-style range header into a Romeo range.
    if (row[0]?.value === 'for' && row[2]?.value === 'in' &&
        row[3]?.value === 'range' && row[4]?.value === '(' &&
        row.at(-2)?.value === ')' && row.at(-1)?.value === ':') {
      const args = [[]]
      let nesting = 0
      for (const t of row.slice(5, -2)) {
        if (t.value === ',' && nesting === 0) args.push([])
        else {
          args.at(-1).push(t)
          if (['(', '[', '{'].includes(t.value)) nesting++
          if ([')', ']', '}'].includes(t.value)) nesting--
        }
      }
      if (args.length === 1 && args[0].length) {
        row = [...row.slice(0, 3), { type: 'int', value: 0, text: '0', line, col: row[3].col },
          op('..', row[3]), ...args[0], row.at(-1)]
      } else if (args.length === 2 && args.every(a => a.length)) {
        row = [...row.slice(0, 3), ...args[0], op('..', row[3]), ...args[1], row.at(-1)]
      }
    }
    const first = row[0]
    if (depth === 0) {
      const prefix = lines[line - 1].match(/^[ \t]*/)[0]
      if (prefix.includes('\t')) throw new RomeoError('use spaces for indentation', line, 1)
      const indent = prefix.length
      if (pending) {
        if (indent <= indents.at(-1)) throw new RomeoError('expected an indented block', line, first.col)
        indents.push(indent)
        pending = false
      } else {
        while (indent < indents.at(-1)) {
          indents.pop()
          result.push(op('}', first))
        }
        if (indent !== indents.at(-1)) throw new RomeoError('inconsistent indentation', line, first.col)
      }
    }
    for (let i = 0; i < row.length; i++) {
      const t = row[i]
      if (t.type === 'kw' && t.value === 'needs' && row[i + 1]?.type === 'ident') {
        result.push(t, op('{', t))
        i++
        while (i < row.length && (row[i].type === 'ident' || row[i].value === ',')) {
          result.push(row[i++])
        }
        result.push(op('}', row[i - 1]))
        i--
      } else if (t.type === 'ident' && t.value === 'elif' && i === 0) {
        result.push(kw('else', t), kw('if', t))
      } else if (t.type === 'ident' && Object.hasOwn(words, t.value)) {
        result.push(kw(words[t.value], t))
      } else if (t.type === 'ident' && Object.hasOwn(operators, t.value)) {
        result.push(op(operators[t.value], t))
      } else if (t.type === 'ident' && t.value === 'pass' && row.length === 1 && depth === 0) {
        if (indents.length === 1) throw new RomeoError('pass must be inside a block', line, t.col)
      } else if (t.type === 'op' && t.value === ':' && i === row.length - 1 && depth === 0) {
        result.push(op('{', t))
        pending = true
      } else {
        result.push(t)
        if (t.type === 'op') {
          if (['(', '[', '{'].includes(t.value)) depth++
          if ([')', ']', '}'].includes(t.value)) depth = Math.max(0, depth - 1)
        }
      }
    }
  }
  if (pending) throw new RomeoError('expected an indented block', eof.line, eof.col)
  while (indents.length > 1) {
    indents.pop()
    result.push(op('}', eof))
  }
  result.push(eof)
  return result
}
