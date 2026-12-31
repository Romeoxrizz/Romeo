// Romeo lexer: source text -> tokens with 1-based line/column positions.
import { RomeoError } from './errors.js'

const KEYWORDS = new Set([
  'fn', 'let', 'if', 'else', 'while', 'for', 'in', 'return', 'break', 'continue',
  'needs', 'const', 'as', 'true', 'false', 'i32', 'f64', 'bool', 'str',
  'struct', 'enum', 'match', 'trait', 'impl',
])

const THREE_CHAR_OPS = new Set(['..='])
const TWO_CHAR_OPS = new Set([
  '->', '==', '!=', '<=', '>=', '&&', '||', '..', '::', '=>',
  '+=', '-=', '*=', '/=', '%=', '|>',
])
const ONE_CHAR_OPS = new Set([...'(){}:,=+-*/%!<>;[].'])

const isDigit = (c) => c >= '0' && c <= '9'
const isIdentStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'
const isIdentChar = (c) => isIdentStart(c) || isDigit(c)

const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '0': '\0' }

export function lex(source, { singleQuotes = false } = {}) {
  const tokens = []
  const n = source.length
  let i = 0
  let line = 1
  let col = 1

  while (i < n) {
    const c = source[i]

    if (c === '\n') { i += 1; line += 1; col = 1; continue }
    if (c === ' ' || c === '\t' || c === '\r') { i += 1; col += 1; continue }

    // line comment
    if (c === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i += 1
      continue
    }

    // integer or float literal (underscores allowed as separators)
    if (isDigit(c)) {
      const startLine = line
      const startCol = col
      let text = ''
      while (i < n && (isDigit(source[i]) || source[i] === '_')) {
        if (source[i] !== '_') text += source[i]
        i += 1
        col += 1
      }
      // A '.' only starts a fraction when a digit follows; `1.foo` is not a thing in Romeo.
      if (source[i] === '.' && isDigit(source[i + 1])) {
        text += '.'
        i += 1
        col += 1
        while (i < n && (isDigit(source[i]) || source[i] === '_')) {
          if (source[i] !== '_') text += source[i]
          i += 1
          col += 1
        }
        if (i < n && isIdentChar(source[i])) {
          throw new RomeoError(`invalid number literal: unexpected '${source[i]}'`, line, col)
        }
        const value = Number(text)
        if (!Number.isFinite(value)) {
          throw new RomeoError(`float literal out of range: ${text}`, startLine, startCol)
        }
        tokens.push({ type: 'float', value, text, line: startLine, col: startCol })
        continue
      }
      if (i < n && isIdentChar(source[i])) {
        throw new RomeoError(`invalid number literal: unexpected '${source[i]}'`, line, col)
      }
      const value = Number(text)
      // 2147483648 is allowed through so the parser can accept it as -2147483648 (i32::MIN).
      if (!Number.isSafeInteger(value) || value > 2147483648) {
        throw new RomeoError(`integer literal out of i32 range: ${text}`, startLine, startCol)
      }
      tokens.push({ type: 'int', value, text, line: startLine, col: startCol })
      continue
    }

    // string literal with escapes; newlines inside are rejected
    if (c === '"' || (singleQuotes && c === "'")) {
      const quote = c
      const startLine = line
      const startCol = col
      i += 1
      col += 1
      let value = ''
      for (;;) {
        if (i >= n || source[i] === '\n') {
          throw new RomeoError('unterminated string literal', startLine, startCol)
        }
        const ch = source[i]
        if (ch === quote) { i += 1; col += 1; break }
        if (ch === '\\') {
          const esc = source[i + 1]
          if (esc === "'" && quote === "'") {
            value += "'"
            i += 2
            col += 2
            continue
          }
          if (esc === undefined || !(esc in ESCAPES)) {
            throw new RomeoError(`unknown escape sequence '\\${esc ?? ''}' in string literal`, line, col)
          }
          value += ESCAPES[esc]
          i += 2
          col += 2
          continue
        }
        value += ch
        i += 1
        col += 1
      }
      tokens.push({ type: 'str', value, line: startLine, col: startCol })
      continue
    }

    // identifier or keyword
    if (isIdentStart(c)) {
      const startLine = line
      const startCol = col
      let text = ''
      while (i < n && isIdentChar(source[i])) {
        text += source[i]
        i += 1
        col += 1
      }
      tokens.push({ type: KEYWORDS.has(text) ? 'kw' : 'ident', value: text, line: startLine, col: startCol })
      continue
    }

    const triple = source.slice(i, i + 3)
    if (THREE_CHAR_OPS.has(triple)) {
      tokens.push({ type: 'op', value: triple, line, col })
      i += 3
      col += 3
      continue
    }
    const pair = source.slice(i, i + 2)
    if (TWO_CHAR_OPS.has(pair)) {
      tokens.push({ type: 'op', value: pair, line, col })
      i += 2
      col += 2
      continue
    }
    if (ONE_CHAR_OPS.has(c)) {
      tokens.push({ type: 'op', value: c, line, col })
      i += 1
      col += 1
      continue
    }

    throw new RomeoError(`unexpected character '${c}'`, line, col)
  }

  tokens.push({ type: 'eof', value: '', line, col })
  return tokens
}
