// Portable C backend for the scalar subset. The platform C compiler produces the executable.
import { parseStage, checkStage } from './pipeline.js'
import { loadProject } from './project.js'
import { KERNEL_API } from './kernel-api.js'
import { DENSE_BUILTINS } from './builtins.js'
import { findReclaimableLoops } from './regions.js'

const types = { i32: 'int32_t', f64: 'double', bool: 'bool', str: 'r_string *' }
const ctype = t => {
  if (t === null || t === 'void') return 'void'
  if (!types[t]) throw new Error('Native backend does not support type ' + JSON.stringify(t))
  return types[t]
}
const variable = name => 'rv_' + name
const functionName = name => /[^a-zA-Z0-9_]/.test(name)
  ? 'rg_' + Array.from(name, c => c.codePointAt(0).toString(16)).join('_')
  : 'rf_' + name
const typeSuffix = name => name.includes('<')
  ? 'g_' + Array.from(name, c => c.codePointAt(0).toString(16)).join('_')
  : name
const cstring = text => '"' + Array.from(new TextEncoder().encode(text), b =>
  '\\' + b.toString(8).padStart(3, '0')).join('') + '"'
const fail = node => { throw new Error('Native backend does not support ' + node.kind + ' at ' + node.line + ':' + node.col) }

export function emitC(source, { sourceFile } = {}) {
  const parsed = parseStage(source)
  if (parsed.errors.length) throw parsed.errors[0]
  return emitProgramC(parsed.ast, { sourceFile })
}

// Load imported packages using the same project resolution as the Wasm backend.
export function emitProjectC(entryFile, { sourceOverride, debug = false } = {}) {
  const { units } = loadProject(entryFile, { sourceOverride })
  const program = { kind: 'program', consts: [], fns: [], structs: [], enums: [], traits: [], impls: [] }
  const files = new WeakMap()
  function mark(node, file) {
    if (!node || typeof node !== 'object' || files.has(node)) return
    files.set(node, file)
    for (const child of Object.values(node)) mark(child, file)
  }
  for (const unit of units) {
    const parsed = parseStage(unit.source)
    if (parsed.errors.length) throw parsed.errors[0]
    if (debug) mark(parsed.ast, unit.file)
    for (const key of ['consts', 'fns', 'structs', 'enums', 'traits', 'impls']) program[key].push(...parsed.ast[key])
  }
  return emitProgramC(program, { files })
}

function emitProgramC(ast, { sourceFile, files } = {}) {
  const checked = checkStage(ast)
  if (checked.errors.length) throw checked.errors[0]
  const arrays = new Map()
  const structs = new Map([...checked.context.typeEnv.types].filter(([, t]) => t.kind === 'struct'))
  const enums = new Map([...checked.context.typeEnv.types].filter(([, t]) => t.kind === 'enum'))
  // Concrete generic data layouts are attached to checked expressions and instances.
  const seen = new WeakSet()
  function collectTypes(node) {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (node.kind === 'struct' && node.fieldMap instanceof Map) structs.set(node.name, node)
    if (node.kind === 'enum' && node.variantMap instanceof Map) enums.set(node.name, node)
    if (node instanceof Map) { for (const value of node.values()) collectTypes(value); return }
    for (const value of Object.values(node)) collectTypes(value)
  }
  collectTypes(ast)
  collectTypes(checked.instances)
  for (const info of checked.functions.values()) collectTypes(info)
  let loopId = 0
  function ctype(t) {
    if (t === null || t === 'void') return 'void'
    const name = typeof t === 'object' ? t?.name : t
    if (structs.has(name)) return 'rs_' + typeSuffix(name) + ' *'
    if (enums.has(name)) return 're_' + typeSuffix(name) + ' *'
    if (typeof t === 'object' && t?.kind === 'array') {
      const elem = ctype(t.elem)
      if (!Number.isInteger(t.len) || t.len < 0) throw new Error('Native backend requires a resolved array length')
      const key = elem + ':' + t.len
      if (!arrays.has(key)) arrays.set(key, { name: 'ra_' + arrays.size, elem, len: t.len })
      return arrays.get(key).name + ' *'
    }
    if (!types[t]) throw new Error('Native backend does not support type ' + JSON.stringify(t))
    return types[t]
  }
  function arrayInfo(t) {
    if (t?.kind !== 'array') throw new Error('Native backend requires an array')
    ctype(t)
    return arrays.get(ctype(t.elem) + ':' + t.len)
  }
  const fns = [...ast.fns.filter(fn => !fn.typeParams.length),
    ...ast.impls.flatMap(impl => impl.methods), ...checked.instances]
  const lineDirective = node => (files?.get(node) ?? sourceFile) && node?.line
    ? '\n#line ' + node.line + ' ' + JSON.stringify(files?.get(node) ?? sourceFile) + '\n' : ''
  const reclaimableLoops = findReclaimableLoops(ast)
  // The checker folds constant references into literal expressions.
  const signatures = fns.map(fn => {
    if (fn.typeParams.length) throw new Error('Native backend does not support generics')
    if (fn.needs.some(effect => effect.name !== 'Stdio'))
      throw new Error('Native backend supports only the Stdio effect')
    const info = checked.functions.get(fn.name)
    return ctype(info.ret) + ' ' + functionName(fn.name) + '(' +
      (fn.params.map((p, i) => ctype(info.params[i]) + ' ' + variable(p.name)).join(', ') || 'void') + ')'
  })
  function arithmetic(op, a, b, type) {
    if (type === 'str') {
      if (op === '+') return 'r_concat(' + a + ', ' + b + ')'
      if (['==', '!=', '<', '<=', '>', '>='].includes(op))
        return '(r_cmp(' + a + ', ' + b + ') ' + op + ' 0)'
    }
    if (type === 'i32' && ['+', '-', '*', '/', '%'].includes(op)) {
      const helper = { '+': 'r_add', '-': 'r_sub', '*': 'r_mul', '/': 'r_div', '%': 'r_mod' }[op]
      return helper + '(' + a + ', ' + b + ')'
    }
    if (!['+', '-', '*', '/', '==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(op)) {
      throw new Error('Native backend does not support operator ' + op)
    }
    return '((' + a + ') ' + op + ' (' + b + '))'
  }
  function expr(e) {
    switch (e.kind) {
      case 'int': return '((int32_t)(' + e.value + 'LL))'
      case 'float': {
        let literal = Object.is(e.value, -0) ? '-0.0' : String(e.value)
        if (!/[.eE]/.test(literal)) literal += '.0'
        return '(' + literal + ')'
      }
      case 'bool': return e.value ? 'true' : 'false'
      case 'str': return 'r_string_new(' + cstring(e.value) + ', ' + new TextEncoder().encode(e.value).length + ')'
      case 'var': return variable(e.name)
      // Match arms may contain blocks. GCC and Clang support statement expressions.
      case 'block': return '(' + block(e) + ')'
      case 'structLit': {
        const name = 'rs_' + typeSuffix(e.type.name)
        return '((' + name + ' *)r_copy(&( ' + name + ' ){ ' +
          e.fields.map(f => '.f_' + f.name + ' = ' + expr(f.value)).join(', ') +
          ' }, sizeof(' + name + ')))'
      }
      case 'enumCtor': {
        const name = 're_' + typeSuffix(e.type.name), v = e.variant
        const fields = ['.tag = ' + v.tag, ...e.args.map((a, i) => '.v_' + v.tag + '_' + i + ' = ' + expr(a))]
        return '((' + name + ' *)r_copy(&( ' + name + ' ){ ' + fields.join(', ') + ' }, sizeof(' + name + ')))'
      }
      case 'match': {
        const id = loopId++, value = 'r_match_' + id, result = 'r_result_' + id
        let out = '({ ' + ctype(e.scrutinee.type) + ' ' + value + ' = ' + expr(e.scrutinee) + '; '
        const voidResult = e.type === 'void' || e.type === null
        if (!voidResult) out += ctype(e.type) + ' ' + result + '; '
        function pattern(p, access, tests, bindings) {
          if (p.kind === 'wildcard') return
          if (p.kind === 'bind') { bindings.push(ctype(p.type) + ' ' + variable(p.name) + ' = ' + access + '; '); return }
          if (p.kind === 'enum') {
            tests.push('(' + access + ')->tag == ' + p.variant.tag)
            p.args.forEach((sub, i) => pattern(sub, '(' + access + ')->v_' + p.variant.tag + '_' + i, tests, bindings))
            return
          }
          if (['int', 'bool', 'float', 'str'].includes(p.kind)) {
            tests.push(arithmetic('==', access, expr(p), p.type)); return
          }
          return fail(p)
        }
        e.arms.forEach((arm, index) => {
          const tests = [], bindings = []
          pattern(arm.pattern, value, tests, bindings)
          out += (index ? 'else ' : '') + 'if (' + (tests.join(' && ') || 'true') + ') { ' +
            bindings.join('') + (voidResult ? '' : result + ' = ') + expr(arm.body) + '; } '
        })
        out += 'else abort(); ' + (voidResult ? '(void)0;' : result + ';') + ' })'
        return out
      }
      case 'field': return '((' + expr(e.target) + ')->f_' + e.name + ')'
      case 'arrayLit': {
        const a = arrayInfo(e.type)
        return '((' + a.name + ' *)r_copy(&( ' + a.name + ' ){ .data = {' +
          e.items.map(expr).join(', ') + '} }, sizeof(' + a.name + ')))'
      }
      case 'arrayRepeat': {
        const a = arrayInfo(e.type)
        return a.name + '_repeat(' + expr(e.value) + ')'
      }
      case 'index': {
        if (e.target.type === 'str') return 'r_byte(' + expr(e.target) + ', ' + expr(e.index) + ')'
        const a = arrayInfo(e.target.type)
        return '((' + expr(e.target) + ')->data[r_index(' + expr(e.index) + ', ' + a.len + ')])'
      }
      case 'unary':
        if (e.op === '-' && e.type === 'i32') return 'r_sub(0, ' + expr(e.expr) + ')'
        return '(' + e.op + '(' + expr(e.expr) + '))'
      case 'binary': return arithmetic(e.op, expr(e.left), expr(e.right), e.left.type)
      case 'cast':
        if (e.type === 'i32' && e.expr.type === 'f64') return 'r_sat(' + expr(e.expr) + ')'
        return '((' + ctype(e.type) + ')(' + expr(e.expr) + '))'
      case 'call':
        if (Object.hasOwn(KERNEL_API, e.name) || ['read_key', 'write_char', 'poll_key'].includes(e.name)) return fail(e)
        if (DENSE_BUILTINS.has(e.name)) {
          const id = loopId++, p = 'r_dense_p_' + id, n = 'r_dense_n_' + id
          const i = 'r_dense_i_' + id, v = 'r_dense_v_' + id, data = 'r_dense_data_' + id
          const buffer = e.bufferType, bt = ctype(buffer), elem = ctype(buffer.typeArgs[0])
          const tag = 'rs_' + typeSuffix(buffer.name), offset = 'offsetof(' + tag + ', f_first)'
          if (e.name === 'dense_capacity') return '((' + expr(e.args[0]) + ')->f_capacity)'
          if (e.name === 'dense_alloc') {
            const bytes = 'r_dense_bytes_' + id
            return '({ ' + elem + ' ' + v + ' = ' + expr(e.args[0]) + '; int32_t ' + n + ' = ' + expr(e.args[1]) + '; ' +
              'if (' + n + ' < 1 || (size_t)' + n + ' > (INT32_MAX - ' + offset + ') / sizeof(' + elem + ')) abort(); ' +
              'size_t ' + bytes + ' = ' + offset + ' + (size_t)' + n + ' * sizeof(' + elem + '); ' +
              'if (' + bytes + ' < sizeof(' + tag + ')) ' + bytes + ' = sizeof(' + tag + '); ' +
              bt + ' ' + p + ' = r_alloc(' + bytes + '); ' + p + '->f_capacity = ' + n + '; ' +
              elem + ' *' + data + ' = (' + elem + ' *)((char *)' + p + ' + ' + offset + '); ' +
              'for (int32_t ' + i + ' = 0; ' + i + ' < ' + n + '; ++' + i + ') ' + data + '[' + i + '] = ' + v + '; ' + p + '; })'
          }
          const value = e.name === 'dense_set' ? elem + ' ' + v + ' = ' + expr(e.args[2]) + '; ' : ''
          return '({ ' + bt + ' ' + p + ' = ' + expr(e.args[0]) + '; int32_t ' + i + ' = ' + expr(e.args[1]) + '; ' +
            value + 'r_index(' + i + ', ' + p + '->f_capacity); ' +
            elem + ' *' + data + ' = (' + elem + ' *)((char *)' + p + ' + ' + offset + '); ' +
            (e.name === 'dense_set' ? data + '[' + i + '] = ' + v + '; (void)0;' : data + '[' + i + '];') + ' })'
        }
        if (e.name === 'read_source') return 'r_read_source()'
        if (e.name === 'print') {
          const a = e.args[0]
          if (a.type === 'str') return 'r_print_string(' + expr(a) + ')'
          if (a.type === 'i32') return 'printf("%" PRId32 "\\n", ' + expr(a) + ')'
          if (a.type === 'f64') return 'printf("%.17g\\n", ' + expr(a) + ')'
          if (a.type === 'bool') return 'puts((' + expr(a) + ') ? "true" : "false")'
          return fail(a)
        }
        if (e.name === 'len' && e.args[0].type?.kind === 'array') {
          const a = arrayInfo(e.args[0].type)
          return '((void)(' + expr(e.args[0]) + '), ' + a.len + ')'
        }
        if (e.name === 'len' && e.args[0].type === 'str') return '((' + expr(e.args[0]) + ')->len)'
        if (e.name === 'slice') return 'r_slice(' + e.args.map(expr).join(', ') + ')'
        if (['contains', 'starts_with', 'ends_with', 'index_of'].includes(e.name))
          return 'r_' + e.name + '(' + e.args.map(expr).join(', ') + ')'
        if (e.name === 'to_str') {
          const a = e.args[0]
          if (a.type === 'str') return expr(a)
          if (['i32', 'f64', 'bool'].includes(a.type)) return 'r_str_' + a.type + '(' + expr(a) + ')'
        }
        if (['len', 'to_str', 'host_call', 'contains', 'starts_with', 'ends_with', 'index_of', 'slice',
             'parse_i32', 'parse_f64', 'parse_bool', 'json_quote', 'json_unquote', 'json_get'].includes(e.name)) return fail(e)
        return functionName(e.name) + '(' + e.args.map(expr).join(', ') + ')'
      case 'if':
        if (!e.then.stmts.length && e.then.tail && e.else?.kind === 'block' && !e.else.stmts.length && e.else.tail) {
          return '((' + expr(e.cond) + ') ? (' + expr(e.then.tail) + ') : (' + expr(e.else.tail) + '))'
        }
        return fail(e)
      default: return fail(e)
    }
  }
  function block(b, tailReturn = false) {
    let out = '{\n' + b.stmts.map(s => lineDirective(s) + stmt(s)).join('\n')
    if (b.tail) {
      out += lineDirective(b.tail)
      if (b.tail.kind === 'if') out += '\n' + branch(b.tail, tailReturn)
      else out += '\n' + (tailReturn ? 'return ' : '') + expr(b.tail) + ';'
    }
    return out + '\n}'
  }
  function branch(e, tailReturn = false) {
    return 'if (' + expr(e.cond) + ') ' + block(e.then, tailReturn) +
      (e.else ? ' else ' + (e.else.kind === 'if' ? branch(e.else, tailReturn) : block(e.else, tailReturn)) : '')
  }
  function stmt(s) {
    switch (s.kind) {
      case 'let': return ctype(s.varType) + ' ' + variable(s.name) + ' = ' + expr(s.init) + ';'
      case 'assign': {
        const name = variable(s.name), rhs = expr(s.value)
        return name + ' = ' + (s.op === '=' ? rhs : arithmetic(s.op[0], name, rhs, s.varType)) + ';'
      }
      case 'indexAssign': return expr(s.target) + ' = ' + expr(s.value) + ';'
      case 'fieldAssign': return expr(s.target) + ' = ' + expr(s.value) + ';'
      case 'return': return 'return' + (s.value ? ' ' + expr(s.value) : '') + ';'
      case 'while': {
        const body = block(s.body)
        if (!reclaimableLoops.has(s)) return 'while (' + expr(s.cond) + ') ' + body
        const mark = 'r_region_' + loopId++
        return 'while (' + expr(s.cond) + ') { r_allocation *' + mark + ' = r_allocations; ' + body + ' r_reset(' + mark + '); }'
      }
      case 'for': {
        const name = variable(s.varName)
        const body = block(s.body)
        if (!reclaimableLoops.has(s)) return '{ int32_t r_end = ' + expr(s.end) + '; for (int32_t ' + name + ' = ' + expr(s.start) +
          '; ' + name + (s.inclusive ? ' <= ' : ' < ') + 'r_end; ' + name + ' = r_add(' + name + ', 1)) ' + body + ' }'
        const mark = 'r_region_' + loopId++
        return '{ int32_t r_end = ' + expr(s.end) + '; for (int32_t ' + name + ' = ' + expr(s.start) +
          '; ' + name + (s.inclusive ? ' <= ' : ' < ') + 'r_end; ' + name + ' = r_add(' + name + ', 1)) { r_allocation *' +
          mark + ' = r_allocations; ' + body + ' r_reset(' + mark + '); } }'
      }
      case 'forEach': {
        const a = arrayInfo(s.iterable.type), id = loopId++
        const ptr = 'r_items_' + id, index = 'r_i_' + id
        return '{ ' + a.name + ' *' + ptr + ' = ' + expr(s.iterable) + '; for (int32_t ' + index +
          ' = 0; ' + index + ' < ' + a.len + '; ++' + index + ') { ' + ctype(s.iterable.type.elem) +
          ' ' + variable(s.varName) + ' = ' + ptr + '->data[' + index + ']; ' + block(s.body) + ' } }'
      }
      case 'break': return 'break;'
      case 'continue': return 'continue;'
      case 'expr': return s.expr.kind === 'if' ? branch(s.expr) : expr(s.expr) + ';'
      default: return fail(s)
    }
  }
  const prelude = `#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <limits.h>
static int32_t r_add(int32_t a, int32_t b) { return (int32_t)((uint32_t)a + (uint32_t)b); }
static int32_t r_sub(int32_t a, int32_t b) { return (int32_t)((uint32_t)a - (uint32_t)b); }
static int32_t r_mul(int32_t a, int32_t b) { return (int32_t)((uint32_t)a * (uint32_t)b); }
static int32_t r_div(int32_t a, int32_t b) { if (!b || (a == INT32_MIN && b == -1)) abort(); return a / b; }
static int32_t r_mod(int32_t a, int32_t b) { if (!b) abort(); if (b == -1) return 0; return a % b; }
static int32_t r_sat(double x) { if (isnan(x)) return 0; if (x >= INT32_MAX) return INT32_MAX; if (x <= INT32_MIN) return INT32_MIN; return (int32_t)x; }
typedef struct r_allocation { struct r_allocation *next; max_align_t alignment; } r_allocation;
static r_allocation *r_allocations = NULL;
static void r_cleanup(void) { while (r_allocations) { r_allocation *p = r_allocations; r_allocations = p->next; free(p); } }
static void *r_alloc(size_t size) {
  if (!r_allocations && atexit(r_cleanup)) abort();
  r_allocation *p = malloc(sizeof(*p) + size); if (!p) abort();
  p->next = r_allocations; r_allocations = p; return p + 1;
}
static void r_reset(r_allocation *mark) {
  while (r_allocations != mark) {
    if (!r_allocations) abort();
    r_allocation *p = r_allocations; r_allocations = p->next; free(p);
  }
}
static void *r_copy(const void *src, size_t size) { void *p = r_alloc(size); memcpy(p, src, size); return p; }
static int32_t r_index(int32_t i, int32_t len) { if (i < 0 || i >= len) abort(); return i; }
typedef struct { int32_t len; unsigned char data[]; } r_string;
static r_string *r_string_new(const char *data, int32_t len) {
  if (len < 0) abort();
  r_string *s = r_alloc(sizeof(*s) + (size_t)len);
  s->len = len; if (len) memcpy(s->data, data, (size_t)len); return s;
}
static r_string *r_concat(r_string *a, r_string *b) {
  if (a->len > INT32_MAX - b->len) abort();
  r_string *s = r_alloc(sizeof(*s) + (size_t)a->len + (size_t)b->len);
  s->len = a->len + b->len;
  memcpy(s->data, a->data, a->len); memcpy(s->data + a->len, b->data, b->len); return s;
}
static int r_cmp(r_string *a, r_string *b) {
  int32_t n = a->len < b->len ? a->len : b->len;
  int c = memcmp(a->data, b->data, n);
  return c ? c : (a->len > b->len) - (a->len < b->len);
}
static int32_t r_byte(r_string *s, int32_t i) { return s->data[r_index(i, s->len)]; }
static r_string *r_slice(r_string *s, int32_t a, int32_t b) {
  if (a < 0 || b < a || b > s->len) abort();
  return r_string_new((const char *)s->data + a, b - a);
}
static int32_t r_index_of(r_string *s, r_string *part) {
  if (part->len > s->len) return -1;
  for (int32_t i = 0; i <= s->len - part->len; ++i)
    if (!memcmp(s->data + i, part->data, part->len)) return i;
  return -1;
}
static bool r_contains(r_string *s, r_string *part) { return r_index_of(s, part) >= 0; }
static bool r_starts_with(r_string *s, r_string *p) {
  return p->len <= s->len && !memcmp(s->data, p->data, p->len);
}
static bool r_ends_with(r_string *s, r_string *p) {
  return p->len <= s->len && !memcmp(s->data + s->len - p->len, p->data, p->len);
}
static void r_print_string(r_string *s) { fwrite(s->data, 1, s->len, stdout); putchar(10); }
static r_string *r_str_i32(int32_t v) {
  char buf[64]; int n = snprintf(buf, sizeof(buf), "%" PRId32, v);
  return r_string_new(buf, n);
}
static r_string *r_str_f64(double v) {
  char buf[64]; int n = snprintf(buf, sizeof(buf), "%.17g", v);
  return r_string_new(buf, n);
}
static r_string *r_str_bool(bool v) { return r_string_new(v ? "true" : "false", v ? 4 : 5); }
static int32_t r_len(r_string *s) { return s->len; }
static r_string *r_read_source(void) {
  size_t size = 0, cap = 4096;
  char *buf = malloc(cap); if (!buf) abort();
  for (;;) {
    size_t n = fread(buf + size, 1, cap - size, stdin); size += n;
    if (ferror(stdin)) abort();
    if (feof(stdin)) break;
    if (size == cap) {
      if (cap > (size_t)INT32_MAX / 2) abort();
      cap *= 2; char *next = realloc(buf, cap); if (!next) abort(); buf = next;
    }
  }
  r_string *s = r_string_new(buf, (int32_t)size); free(buf); return s;
}
`
  const bodies = fns.map((fn, i) => lineDirective(fn) + signatures[i] + ' ' + block(fn.body, fn.ret !== null))
  const main = ast.fns.find(fn => fn.name === 'main')
  if (!main || main.params.length || ![null, 'i32'].includes(main.ret)) {
    throw new Error('Native executable requires main() returning void or i32')
  }
  for (const info of structs.values()) for (const field of info.fields) ctype(field.type)
  const arrayTypes = [...arrays.values()].map(a =>
    'typedef struct { ' + a.elem + ' data[' + Math.max(1, a.len) + ']; } ' + a.name + ';\n' +
    'static ' + a.name + ' *' + a.name + '_repeat(' + a.elem + ' value) { ' +
    a.name + ' *p = r_alloc(sizeof(*p)); for (int32_t i = 0; i < ' + a.len +
    '; ++i) p->data[i] = value; return p; }').join('\n')
  const structNames = [...structs.keys()].map(name => 'typedef struct rs_' + typeSuffix(name) + ' rs_' + typeSuffix(name) + ';')
    .concat([...enums.keys()].map(name => 'typedef struct re_' + typeSuffix(name) + ' re_' + typeSuffix(name) + ';')).join('\n')
  const structTypes = [...structs].map(([name, info]) => 'struct rs_' + typeSuffix(name) + ' { ' +
    info.fields.map(f => ctype(f.type) + ' f_' + f.name + ';').join(' ') + ' };').join('\n')
  const enumTypes = [...enums].map(([name, info]) => 'struct re_' + typeSuffix(name) + ' { int32_t tag; ' +
    info.variants.flatMap(v => v.fields.map((t, i) => ctype(t) + ' v_' + v.tag + '_' + i + ';')).join(' ') + ' };').join('\n')
  return prelude + '\n' + structNames + '\n' + arrayTypes + '\n' + structTypes + '\n' + enumTypes + '\n' +
    signatures.map(s => s + ';').join('\n') + '\n' +
    bodies.join('\n') + '\nint main(void) { ' +
    (main.ret === 'i32' ? 'return rf_main();' : 'rf_main(); return 0;') + ' }\n'
}
