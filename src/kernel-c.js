// Freestanding scalar Romeo backend for 32-bit x86 Multiboot kernels.
import { parseStage, checkStage } from './pipeline.js'
import { KERNEL_API } from './kernel-api.js'

const name = n => 'rf_' + n
const variable = n => 'rv_' + n
function type(t) {
  if (t === 'i32') return 'i32'
  if (t === 'bool') return '_Bool'
  if (t === null || t === 'void') return 'void'
  throw new Error('Kernel target supports only i32, bool and void, found ' + JSON.stringify(t))
}
function literal(s) {
  const bytes = new TextEncoder().encode(s)
  return { c: '"' + [...bytes].map(b => '\\' + b.toString(8).padStart(3, '0')).join('') + '"', n: bytes.length }
}
export function emitKernelC(source) {
  const parsed = parseStage(source)
  if (parsed.errors.length) throw parsed.errors[0]
  const ast = parsed.ast, checked = checkStage(ast)
  if (checked.errors.length) throw checked.errors[0]
  if (ast.structs.length || ast.enums.length || ast.traits.length || ast.impls.length ||
      checked.instances.length || ast.fns.some(f => f.typeParams.length))
    throw new Error('Kernel target currently supports scalar functions only')
  const main = ast.fns.find(f => f.name === 'main')
  if (!main || main.params.length || main.ret !== 'i32') throw new Error('Kernel requires main() -> i32')
  const functions = new Set(ast.fns.map(f => f.name))
  function fail(node) { throw new Error('Kernel target does not support ' + node.kind + ' at ' + node.line + ':' + node.col) }
  function arithmetic(op, a, b, t) {
    if (t === 'i32' && ['+', '-', '*'].includes(op))
      return '((i32)((u32)(' + a + ') ' + op + ' (u32)(' + b + ')))'
    if (t === 'i32' && ['/', '%'].includes(op))
      return (op === '/' ? 'k_div' : 'k_mod') + '(' + a + ', ' + b + ')'
    if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(op))
      return '((' + a + ') ' + op + ' (' + b + '))'
    throw new Error('Unsupported kernel operator ' + op)
  }
  function expr(e) {
    switch (e.kind) {
      case 'int': return '((i32)' + e.value + 'u)'
      case 'bool': return e.value ? '1' : '0'
      case 'var': return variable(e.name)
      case 'unary':
        if (e.op === '-' && e.type === 'i32') return arithmetic('-', '0', expr(e.expr), 'i32')
        return '(' + e.op + '(' + expr(e.expr) + '))'
      case 'binary': return arithmetic(e.op, expr(e.left), expr(e.right), e.left.type)
      case 'cast':
        if (e.type === e.expr.type) return expr(e.expr)
        return fail(e)
      case 'call': {
        if (e.name === 'read_key') return 'k_read_key()'
        if (e.name === 'poll_key') return 'k_poll_key()'
        if (e.name === 'write_char') return 'k_write_char(' + expr(e.args[0]) + ')'
        if (Object.hasOwn(KERNEL_API, e.name)) return 'k_' + e.name + '(' + e.args.map(expr).join(', ') + ')'
        if (e.name === 'print') {
          const a = e.args[0]
          if (a.kind === 'str') {
            const s = literal(a.value)
            return '(k_write(' + s.c + ', ' + s.n + '), k_write_char(10))'
          }
          if (a.type === 'i32') return '(k_print_i32(' + expr(a) + '), k_write_char(10))'
          if (a.type === 'bool') return 'k_print_bool(' + expr(a) + ')'
          return fail(a)
        }
        if (!functions.has(e.name)) throw new Error('Kernel target does not support call ' + e.name)
        return name(e.name) + '(' + e.args.map(expr).join(', ') + ')'
      }
      case 'if':
        if (!e.then.stmts.length && e.then.tail && e.else?.kind === 'block' &&
            !e.else.stmts.length && e.else.tail)
          return '((' + expr(e.cond) + ') ? (' + expr(e.then.tail) + ') : (' + expr(e.else.tail) + '))'
        return fail(e)
      default: return fail(e)
    }
  }
  function branch(e, returns = false) {
    return 'if (' + expr(e.cond) + ') ' + block(e.then, returns) +
      (e.else ? ' else ' + (e.else.kind === 'if' ? branch(e.else, returns) : block(e.else, returns)) : '')
  }
  function stmt(s) {
    switch (s.kind) {
      case 'let': return type(s.varType) + ' ' + variable(s.name) + ' = ' + expr(s.init) + ';'
      case 'assign': {
        const v = variable(s.name), rhs = expr(s.value)
        return v + ' = ' + (s.op === '=' ? rhs : arithmetic(s.op[0], v, rhs, s.varType)) + ';'
      }
      case 'while': return 'while (' + expr(s.cond) + ') ' + block(s.body)
      case 'return': return 'return' + (s.value ? ' ' + expr(s.value) : '') + ';'
      case 'break': return 'break;'
      case 'continue': return 'continue;'
      case 'expr': return s.expr.kind === 'if' ? branch(s.expr) : expr(s.expr) + ';'
      default: return fail(s)
    }
  }
  function block(b, returns = false) {
    let result = '{\n' + b.stmts.map(stmt).join('\n') + '\n'
    if (b.tail) result += b.tail.kind === 'if' ? branch(b.tail, returns) :
      (returns ? 'return ' : '') + expr(b.tail) + ';'
    return result + '\n}'
  }
  const signatures = ast.fns.map(f => {
    if (f.needs.some(e => !['Stdio', 'Kernel'].includes(e.name))) throw new Error('Unsupported kernel effect')
    return type(f.ret) + ' ' + name(f.name) + '(' +
      (f.params.map(p => type(p.type) + ' ' + variable(p.name)).join(', ') || 'void') + ')'
  })
  const runtime = 'typedef __INT32_TYPE__ i32;\ntypedef __UINT32_TYPE__ u32;\n' +
    'extern void k_write(const char *, unsigned int);\nextern void k_write_char(i32);\n' +
    'extern i32 k_read_key(void);\nextern i32 k_poll_key(void);\nextern void k_print_i32(i32);\nextern void k_print_bool(i32);\nextern void k_halt(void);\n' +
    Object.entries(KERNEL_API).map(([n, arity]) => 'extern i32 k_' + n + '(' +
      (arity ? Array(arity).fill('i32').join(', ') : 'void') + ');\n').join('') +
    'static i32 k_div(i32 a, i32 b) { if (!b || (a == (-2147483647 - 1) && b == -1)) k_halt(); return a / b; }\n' +
    'static i32 k_mod(i32 a, i32 b) { if (!b) k_halt(); if (b == -1) return 0; return a % b; }\n'
  return runtime + signatures.map(s => s + ';').join('\n') + '\n' +
    ast.fns.map((f, i) => signatures[i] + ' ' + block(f.body, f.ret !== null)).join('\n') + '\n'
}
