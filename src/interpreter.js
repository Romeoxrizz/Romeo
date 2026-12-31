// Checked-AST Romeo reference interpreter. The WebAssembly backend remains the
// production execution path; this interpreter is for debugging and differential tests.
import { parseStage, checkStage } from './pipeline.js'
import { RomeoError } from './errors.js'
import { satF64ToI32, compareBytes } from './types.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class RomeoRuntimeError extends Error {
  constructor(message, { code = 'R0001', line = 0, col = 0, stackFrames = [] } = {}) {
    super(message)
    this.name = 'RomeoRuntimeError'
    this.code = code
    this.line = line
    this.col = col
    this.stackFrames = stackFrames
  }
  toString() {
    const where = this.line ? ` at ${this.line}:${this.col}` : ''
    const frames = this.stackFrames.map(frame => `\n  at ${frame.name} (${frame.line}:${frame.col})`).join('')
    return `${this.name} [${this.code}]${where}: ${this.message}${frames}`
  }
}

class Scope {
  constructor(parent = null) { this.parent = parent; this.values = new Map() }
  define(name, value) { this.values.set(name, value) }
  get(name, node) {
    for (let scope = this; scope; scope = scope.parent) if (scope.values.has(name)) return scope.values.get(name)
    fail(node, `unknown runtime variable '${name}'`, 'R0003')
  }
  set(name, value, node) {
    for (let scope = this; scope; scope = scope.parent) {
      if (scope.values.has(name)) { scope.values.set(name, value); return }
    }
    fail(node, `unknown runtime variable '${name}'`, 'R0003')
  }
}

function fail(node, message, code = 'R0001') {
  throw new RomeoRuntimeError(message, { code, line: node?.line ?? 0, col: node?.col ?? 0 })
}
const returned = value => ({ control: 'return', value })
const broke = Object.freeze({ control: 'break' })
const continued = Object.freeze({ control: 'continue' })
const scalar = value => typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string'
const asI32 = value => value | 0
const stringBytes = value => encoder.encode(String(value))
const stringCompare = (a, b) => compareBytes(stringBytes(a), stringBytes(b))
const stringSlice = (value, start, end) => decoder.decode(stringBytes(value).slice(start, end))

export function interpret(source, { fn = 'main', args = [], print = () => {}, host = {}, maxCallDepth = 1024, maxSteps = 10_000_000 } = {}) {
  const parsed = parseStage(source)
  if (parsed.errors.length) throw parsed.errors[0]
  const checked = checkStage(parsed.ast)
  if (checked.errors.length) throw checked.errors[0]

  const functions = new Map()
  for (const declaration of parsed.ast.fns) if (!(declaration.typeParams ?? []).length) functions.set(declaration.name, declaration)
  for (const impl of parsed.ast.impls ?? []) for (const declaration of impl.methods) functions.set(declaration.name, declaration)
  for (const declaration of checked.instances) functions.set(declaration.name, declaration)
  const constants = checked.constants
  const output = []
  const frames = []
  let steps = maxSteps

  function tick(node) {
    steps--
    if (steps < 0) fail(node, `interpreter step limit exceeded (${maxSteps})`, 'R0004')
  }
  function emit(value) {
    const text = String(value)
    output.push(text)
    print(text)
  }
  function invoke(name, values, node) {
    const declaration = functions.get(name)
    if (!declaration) return builtin(name, values, node)
    if (frames.length >= maxCallDepth) fail(node, `call depth limit exceeded (${maxCallDepth})`, 'R0005')
    if (values.length !== declaration.params.length) fail(node, `fn '${name}' expects ${declaration.params.length} arguments, found ${values.length}`, 'R0006')
    const scope = new Scope()
    declaration.params.forEach((param, index) => scope.define(param.name, values[index], param))
    frames.push({ name: declaration.diagnosticName ?? name, line: node?.line ?? declaration.line, col: node?.col ?? declaration.col })
    try {
      const result = evalBlock(declaration.body, scope)
      return result
    } catch (error) {
      if (error instanceof RomeoRuntimeError) {
        error.stackFrames.push(frames.at(-1))
        throw error
      }
      if (error?.control === 'return') return error.value
      throw error
    } finally { frames.pop() }
  }
  function builtin(name, values, node) {
    const one = () => { if (values.length !== 1) fail(node, `${name} expects 1 argument`, 'R0006'); return values[0] }
    const two = () => { if (values.length !== 2) fail(node, `${name} expects 2 arguments`, 'R0006') }
    if (name === 'print') { one(); emit(values[0]); return undefined }
    if (name === 'to_str') return String(one())
    if (name === 'len') { const value = one(); return typeof value === 'string' ? stringBytes(value).length : value.length }
    if (name === 'contains' || name === 'starts_with' || name === 'ends_with' || name === 'index_of') {
      two(); const a = stringBytes(values[0]), b = stringBytes(values[1])
      let index = -1
      outer: for (let i = 0; i <= a.length - b.length; i++) {
        for (let j = 0; j < b.length; j++) if (a[i + j] !== b[j]) continue outer
        index = i; break
      }
      if (b.length === 0) index = 0
      if (name === 'contains') return index >= 0
      if (name === 'index_of') return index
      if (b.length > a.length) return false
      const offset = name === 'starts_with' ? 0 : a.length - b.length
      return b.every((byte, i) => a[offset + i] === byte)
    }
    if (name === 'slice') {
      if (values.length !== 3) fail(node, 'slice expects 3 arguments', 'R0006')
      const length = stringBytes(values[0]).length, start = values[1] | 0, end = values[2] | 0
      if (start < 0 || end < start || end > length) fail(node, `slice out of bounds: start ${start}, end ${end}, length ${length}`, 'R0010')
      return stringSlice(values[0], start, end)
    }
    if (name === 'parse_i32') {
      const text = String(one()).trim()
      if (!/^[+-]?\d+$/.test(text) || Number(text) < -2147483648 || Number(text) > 2147483647) fail(node, `Invalid i32: ${text}`, 'R0011')
      return Number(text) | 0
    }
    if (name === 'parse_f64') {
      const text = String(one()).trim()
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(Number(text))) fail(node, `Invalid f64: ${text}`, 'R0012')
      return Number(text)
    }
    if (name === 'parse_bool') {
      const text = String(one()).trim()
      if (text !== 'true' && text !== 'false') fail(node, `Invalid bool: ${text}`, 'R0013')
      return text === 'true'
    }
    if (name === 'json_quote') return JSON.stringify(one())
    if (name === 'json_unquote') {
      try { const value = JSON.parse(one()); if (typeof value !== 'string') throw new Error(); return value }
      catch { fail(node, 'Expected a JSON string', 'R0014') }
    }
    if (name === 'json_get') {
      two()
      try {
        const value = JSON.parse(values[0])
        if (value === null || typeof value !== 'object' || !Object.hasOwn(value, values[1])) fail(node, `JSON key not found: ${values[1]}`, 'R0015')
        return JSON.stringify(value[values[1]])
      } catch (error) { if (error instanceof RomeoRuntimeError) throw error; fail(node, 'Invalid JSON input', 'R0016') }
    }
    if (name === 'host_call') {
      two()
      const operation = values[0]
      if (typeof host[operation] !== 'function') fail(node, `Unknown host function: ${operation}`, 'R0017')
      let payload
      try { payload = JSON.parse(values[1]) } catch { fail(node, 'host_call payload is not valid JSON', 'R0016') }
      const result = host[operation](payload)
      if (result && typeof result.then === 'function') fail(node, 'Host functions must return synchronously', 'R0018')
      const encoded = JSON.stringify(result)
      if (encoded === undefined) fail(node, 'Host function must return a JSON value', 'R0018')
      return encoded
    }
    fail(node, `Interpreter does not provide builtin '${name}'`, 'R0099')
  }

  function evalExpr(node, scope) {
    tick(node)
    switch (node.kind) {
      case 'int': return asI32(node.value)
      case 'float': case 'str': return node.value
      case 'bool': return node.value
      case 'var': return constants.has(node.name) ? constants.get(node.name).value : scope.get(node.name, node)
      case 'unary': {
        const value = evalExpr(node.expr, scope)
        return node.op === '!' ? !value : node.type === 'i32' ? asI32(-value) : -value
      }
      case 'binary': {
        const left = evalExpr(node.left, scope)
        if (node.op === '&&') return left && evalExpr(node.right, scope)
        if (node.op === '||') return left || evalExpr(node.right, scope)
        const right = evalExpr(node.right, scope)
        switch (node.op) {
          case '+': return node.type === 'i32' ? asI32(left + right) : left + right
          case '-': return node.type === 'i32' ? asI32(left - right) : left - right
          case '*': return node.type === 'i32' ? Math.imul(left, right) : left * right
          case '/':
            if (node.type === 'i32') {
              if (right === 0 || (left === -2147483648 && right === -1)) fail(node, right === 0 ? 'integer division by zero' : 'integer division overflow', 'R0019')
              return Math.trunc(left / right) | 0
            }
            return left / right
          case '%': if (right === 0) fail(node, 'integer remainder by zero', 'R0019'); return asI32(left % right)
          case '==': return node.left.type === 'str' ? stringCompare(left, right) === 0 : left === right
          case '!=': return node.left.type === 'str' ? stringCompare(left, right) !== 0 : left !== right
          case '<': return node.left.type === 'str' ? stringCompare(left, right) < 0 : left < right
          case '<=': return node.left.type === 'str' ? stringCompare(left, right) <= 0 : left <= right
          case '>': return node.left.type === 'str' ? stringCompare(left, right) > 0 : left > right
          case '>=': return node.left.type === 'str' ? stringCompare(left, right) >= 0 : left >= right
          default: fail(node, `unsupported binary operator '${node.op}'`, 'R0099')
        }
      }
      case 'call': return invoke(node.name, node.args.map(arg => evalExpr(arg, scope)), node)
      case 'methodCall': fail(node, 'unchecked method call reached interpreter', 'R0099')
      case 'if': return evalExpr(node.cond, scope) ? evalBlock(node.then, scope) : node.else ? (node.else.kind === 'if' ? evalExpr(node.else, scope) : evalBlock(node.else, scope)) : undefined
      case 'arrayLit': return node.items.map(item => evalExpr(item, scope))
      case 'arrayRepeat': {
        const value = evalExpr(node.value, scope)
        return Array.from({ length: node.len }, () => value)
      }
      case 'index': {
        const target = evalExpr(node.target, scope), index = evalExpr(node.index, scope) | 0
        const length = typeof target === 'string' ? stringBytes(target).length : target.length
        if (index < 0 || index >= length) fail(node, `index out of bounds: the length is ${length} but the index is ${index}`, 'R0010')
        return typeof target === 'string' ? stringBytes(target)[index] : target[index]
      }
      case 'field': {
        const target = evalExpr(node.target, scope)
        if (!target || !Object.hasOwn(target, node.name)) fail(node, `missing runtime field '${node.name}'`, 'R0020')
        return target[node.name]
      }
      case 'structLit': {
        const value = { __type: node.type.name }
        for (const field of node.fields) value[field.name] = evalExpr(field.value, scope)
        return value
      }
      case 'enumCtor': return { __enum: node.enumType.name, __variant: node.variant.name, values: node.args.map(arg => evalExpr(arg, scope)) }
      case 'cast': {
        const value = evalExpr(node.expr, scope)
        if (node.type === 'f64') return Number(value)
        if (node.type === 'i32') return typeof value === 'number' ? satF64ToI32(value) : asI32(value)
        return value
      }
      case 'match': {
        const value = evalExpr(node.scrutinee, scope)
        for (const arm of node.arms) {
          const bindings = new Map()
          if (matchPattern(arm.pattern, value, bindings)) {
            const armScope = new Scope(scope)
            for (const [name, bound] of bindings) armScope.define(name, bound, arm.pattern)
            return arm.body.kind === 'block' ? evalBlock(arm.body, armScope) : evalExpr(arm.body, armScope)
          }
        }
        fail(node, 'non-exhaustive match reached at runtime', 'R0021')
      }
      case 'block': return evalBlock(node, scope)
      default: fail(node, `Interpreter does not support AST node '${node.kind}'`, 'R0099')
    }
  }

  function matchPattern(pattern, value, bindings) {
    if (pattern.kind === 'wildcard') return true
    if (pattern.kind === 'bind') { bindings.set(pattern.name, value); return true }
    if (pattern.kind === 'int' || pattern.kind === 'float' || pattern.kind === 'bool') return pattern.value === value
    if (pattern.kind === 'str') return stringCompare(pattern.value, value) === 0
    if (pattern.kind === 'enum') {
      if (!value || value.__variant !== pattern.variant.name || value.__enum !== pattern.enumName && !value.__enum.startsWith(pattern.enumName + '<')) return false
      if (pattern.args.length !== value.values.length) return false
      const staged = new Map(bindings)
      for (let index = 0; index < pattern.args.length; index++) if (!matchPattern(pattern.args[index], value.values[index], staged)) return false
      for (const [name, bound] of staged) bindings.set(name, bound)
      return true
    }
    return false
  }

  function evalBlock(block, parent) {
    const scope = new Scope(parent)
    for (const statement of block.stmts) {
      tick(statement)
      switch (statement.kind) {
        case 'let': scope.define(statement.name, evalExpr(statement.init, scope), statement); break
        case 'assign': {
          const current = scope.get(statement.name, statement), value = evalExpr(statement.value, scope)
          if (statement.op === '=') scope.set(statement.name, value, statement)
          else {
            const op = statement.op[0]
            scope.set(statement.name, op === '+' && statement.varType === 'str' ? current + value
              : op === '+' ? (statement.varType === 'i32' ? asI32(current + value) : current + value)
                : op === '-' ? (statement.varType === 'i32' ? asI32(current - value) : current - value)
                  : op === '*' ? (statement.varType === 'i32' ? Math.imul(current, value) : current * value)
                    : op === '/' ? (statement.varType === 'i32'
                      ? (value === 0 || (current === -2147483648 && value === -1)
                        ? fail(statement, value === 0 ? 'integer division by zero' : 'integer division overflow', 'R0019')
                        : Math.trunc(current / value) | 0)
                      : current / value)
                      : value === 0 ? fail(statement, 'integer remainder by zero', 'R0019') : asI32(current % value), statement)
          }
          break
        }
        case 'indexAssign': {
          const target = evalExpr(statement.target.target, scope), index = evalExpr(statement.target.index, scope) | 0
          if (index < 0 || index >= target.length) fail(statement, `index out of bounds: the length is ${target.length} but the index is ${index}`, 'R0010')
          target[index] = evalExpr(statement.value, scope); break
        }
        case 'fieldAssign': {
          const target = evalExpr(statement.target.target, scope)
          target[statement.target.name] = evalExpr(statement.value, scope); break
        }
        case 'return': throw { control: 'return', value: statement.value ? evalExpr(statement.value, scope) : undefined }
        case 'break': throw broke
        case 'continue': throw continued
        case 'while': while (evalExpr(statement.cond, scope)) {
          try { evalBlock(statement.body, scope) }
          catch (control) { if (control === broke) break; if (control !== continued) throw control }
        } break
        case 'for': {
          const start = evalExpr(statement.start, scope) | 0, end = evalExpr(statement.end, scope) | 0
          const limit = statement.inclusive ? (start <= end ? end - start + 1 : 0) : Math.max(0, end - start)
          if (limit > maxSteps) fail(statement, 'range loop exceeds interpreter step limit', 'R0004')
          for (let offset = 0; offset < limit; offset++) {
            const iteration = new Scope(scope); iteration.define(statement.varName, asI32(start + offset), statement)
            try { evalBlock(statement.body, iteration) }
            catch (control) { if (control === broke) break; if (control !== continued) throw control }
          }
          break
        }
        case 'forEach': {
          const iterable = evalExpr(statement.iterable, scope)
          if (!Array.isArray(iterable)) fail(statement, 'for-in loop needs an array', 'R0022')
          for (const value of iterable) {
            const iteration = new Scope(scope); iteration.define(statement.varName, value, statement)
            try { evalBlock(statement.body, iteration) }
            catch (control) { if (control === broke) break; if (control !== continued) throw control }
          }
          break
        }
        case 'expr': evalExpr(statement.expr, scope); break
        default: fail(statement, `Interpreter does not support statement '${statement.kind}'`, 'R0099')
      }
    }
    return block.tail ? evalExpr(block.tail, scope) : undefined
  }

  const entry = functions.get(fn)
  if (!entry) throw new RomeoError(`unknown interpreter entry function '${fn}'`, 0, 0)
  if (args.length !== entry.params.length) fail(entry, `fn '${fn}' expects ${entry.params.length} arguments, found ${args.length}`, 'R0006')
  const entryInfo = checked.functions.get(fn)
  entry.params.forEach((param, index) => {
    const type = entryInfo?.params[index] ?? param.type
    const value = args[index]
    const valid = type === 'i32' ? Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
      : type === 'f64' ? typeof value === 'number'
        : type === 'bool' ? typeof value === 'boolean'
          : type === 'str' ? typeof value === 'string'
            : type?.kind === 'array' ? Array.isArray(value) && value.length === type.len
              : type?.kind === 'struct' ? value?.__type === type.name
                : type?.kind === 'enum' ? value?.__enum === type.name : false
    if (!valid) fail(param, `interpreter argument ${index + 1} of '${fn}' must be ${type?.name ?? type}`, 'R0006')
  })
  const value = invoke(fn, args, entry)
  return { value, output }
}
