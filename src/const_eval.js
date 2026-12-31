// Constant evaluation stage: folds top-level `const` expressions.
// Input: raw AST expression + env { constants, resolveType, err(node, message) }.
// Output: { type, value } or null after reporting an error.
// Invariant: evaluation never mutates the AST and matches runtime arithmetic (i32 wrap,
// IEEE f64, byte-wise string compare, saturating f64 -> i32).
import { typeName, SCALARS, satF64ToI32, compareBytes } from './types.js'

const encoder = new TextEncoder()
const CMP = new Set(['<', '<=', '>', '>='])
const EQ = new Set(['==', '!='])
const LOGIC = new Set(['&&', '||'])

export function evalConst(e, env) {
  switch (e.kind) {
    case 'int': {
      if (e.value > 2147483647) {
        env.err(e, `integer literal out of i32 range: ${e.value}`)
        return null
      }
      return { type: 'i32', value: e.value }
    }
    case 'float': return { type: 'f64', value: e.value }
    case 'bool': return { type: 'bool', value: e.value }
    case 'str': return { type: 'str', value: e.value }
    case 'var': {
      const c = env.constants.get(e.name)
      if (!c) {
        env.err(e, `'${e.name}' is not a constant (consts can only use literals and constants declared earlier)`)
        return null
      }
      return { type: c.type, value: c.value }
    }
    case 'unary': {
      const v = evalConst(e.expr, env)
      if (!v) return null
      if (e.op === '-') {
        if (v.type === 'i32') return { type: 'i32', value: (0 - v.value) | 0 }
        if (v.type === 'f64') return { type: 'f64', value: -v.value }
        env.err(e, `unary '-' expects i32 or f64, found ${typeName(v.type)}`)
        return null
      }
      if (v.type !== 'bool') {
        env.err(e, `'!' expects bool, found ${typeName(v.type)}`)
        return null
      }
      return { type: 'bool', value: !v.value }
    }
    case 'binary': {
      const l = evalConst(e.left, env)
      if (!l) return null
      const r = evalConst(e.right, env)
      if (!r) return null
      return evalConstBinary(e, l, r, env)
    }
    case 'call': {
      if (e.name === 'len' && e.args.length === 1) {
        const a = evalConst(e.args[0], env)
        if (!a) return null
        if (a.type !== 'str') {
          env.err(e, `len expects str, found ${typeName(a.type)}`)
          return null
        }
        return { type: 'i32', value: encoder.encode(a.value).length }
      }
      if (e.name === 'to_str') {
        env.err(e, `'to_str' cannot be used in a constant expression (its formatting belongs to the host)`)
        return null
      }
      env.err(e, `calls are not allowed in constant expressions (only 'len' on a string constant is)`)
      return null
    }
    case 'cast': {
      const v = evalConst(e.expr, env)
      if (!v) return null
      const to = env.resolveType(e.toType)
      if (to === 'error') return null
      if (to === v.type && SCALARS.includes(to)) return v
      if (to === 'f64' && v.type === 'i32') return { type: 'f64', value: v.value }
      if (to === 'i32' && v.type === 'f64') return { type: 'i32', value: satF64ToI32(v.value) }
      env.err(e, `cannot cast ${typeName(v.type)} to ${typeName(to)} (allowed: i32 <-> f64)`)
      return null
    }
    default:
      env.err(e, `this expression is not allowed in a constant expression`)
      return null
  }
}

export function evalConstBinary(e, l, r, env) {
  const op = e.op
  const bad = (want) => {
    env.err(e, `operator '${op}' expects ${want}, found ${typeName(l.type)} and ${typeName(r.type)}`)
    return null
  }
  if (op === '+') {
    if (l.type === 'str' && r.type === 'str') return { type: 'str', value: l.value + r.value }
    if (l.type === 'f64' && r.type === 'f64') return { type: 'f64', value: l.value + r.value }
    if (l.type === 'i32' && r.type === 'i32') return { type: 'i32', value: (l.value + r.value) | 0 }
    return bad('two i32, two f64 or two str')
  }
  if (op === '-' || op === '*' || op === '/') {
    if (l.type === 'i32' && r.type === 'i32') {
      if (op === '/') {
        if (r.value === 0) { env.err(e, 'division by zero in constant expression'); return null }
        if (l.value === -2147483648 && r.value === -1) { env.err(e, 'integer overflow in constant expression (-2147483648 / -1)'); return null }
        return { type: 'i32', value: Math.trunc(l.value / r.value) | 0 }
      }
      if (op === '-') return { type: 'i32', value: (l.value - r.value) | 0 }
      return { type: 'i32', value: Math.imul(l.value, r.value) }
    }
    if (l.type === 'f64' && r.type === 'f64') {
      const value = op === '-' ? l.value - r.value : op === '*' ? l.value * r.value : l.value / r.value
      return { type: 'f64', value }
    }
    return bad(`two ${typeName(l.type)} operands of the same type (i32 or f64)`)
  }
  if (op === '%') {
    if (l.type === 'i32' && r.type === 'i32') {
      if (r.value === 0) { env.err(e, 'remainder by zero in constant expression'); return null }
      return { type: 'i32', value: (l.value % r.value) | 0 }
    }
    return bad('two i32 operands')
  }
  if (EQ.has(op)) {
    if (l.type !== r.type || !SCALARS.includes(l.type)) return bad('two operands of the same type (i32, f64, bool or str)')
    const eq = l.value === r.value
    return { type: 'bool', value: op === '==' ? eq : !eq }
  }
  if (CMP.has(op)) {
    if (!((l.type === 'i32' && r.type === 'i32') || (l.type === 'f64' && r.type === 'f64') || (l.type === 'str' && r.type === 'str'))) return bad('two i32, two f64 or two str operands')
    let value
    if (l.type === 'str') {
      // Byte order (UTF-8 preserves code-point order), not JavaScript's UTF-16 order.
      const c = compareBytes(encoder.encode(l.value), encoder.encode(r.value))
      value = op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0
    } else {
      value = op === '<' ? l.value < r.value : op === '<=' ? l.value <= r.value : op === '>' ? l.value > r.value : l.value >= r.value
    }
    return { type: 'bool', value }
  }
  if (LOGIC.has(op)) {
    if (l.type !== 'bool' || r.type !== 'bool') return bad('two bool operands')
    return { type: 'bool', value: op === '&&' ? l.value && r.value : l.value || r.value }
  }
  env.err(e, `internal: unknown operator '${op}'`)
  return null
}
