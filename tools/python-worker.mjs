// JSON-lines host for the Python integration. One loaded module per process.
import { createInterface } from 'node:readline'
import { compile, parseStage } from '../src/index.js'
import { compileProject, hasUses } from '../src/project.js'
import { instantiate } from '../src/runner.js'
import { readRomeoString } from '../src/ui.js'

let instance, signatures = {}, output = [], scratch = new Map()
const encoder = new TextEncoder()
function primitive(t) { return ['i32', 'f64', 'bool', 'str'].includes(t) }
function typeInfo(t) {
  if (t === null) return 'void'
  if (primitive(t)) return t
  if (t?.kind === 'array' && primitive(t.elem) && t.elem !== 'str' &&
      Number.isInteger(t.len) && t.len > 0) return { elem: t.elem, length: t.len }
  return null
}
function scalar(value, type) {
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw new Error('Expected bool')
    return value ? 1 : 0
  }
  if (type === 'i32') {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) throw new Error('Expected i32')
    return value
  }
  if (type === 'f64') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected finite f64')
    return value
  }
}
function allocate(key, size) {
  let slot = scratch.get(key)
  if (!slot || slot.size < size) {
    slot = { pointer: instance.__alloc(Math.max(size, 1)) >>> 0, size }
    scratch.set(key, slot)
  }
  return slot.pointer
}
function encode(value, type, key) {
  if (type === 'str') {
    if (typeof value !== 'string') throw new Error('Expected str')
    const bytes = encoder.encode(value)
    const ptr = allocate(key, bytes.length + 4)
    const buffer = instance.memory.buffer
    new DataView(buffer).setUint32(ptr, bytes.length, true)
    new Uint8Array(buffer, ptr + 4, bytes.length).set(bytes)
    return ptr
  }
  if (typeof type === 'string') return scalar(value, type)
  if (!Array.isArray(value) || value.length !== type.length) throw new Error('Expected array of length ' + type.length)
  const stride = type.elem === 'f64' ? 8 : 4
  const ptr = allocate(key, stride * type.length)
  const view = new DataView(instance.memory.buffer)
  for (let i = 0; i < value.length; i++) {
    const v = scalar(value[i], type.elem)
    if (type.elem === 'f64') view.setFloat64(ptr + i * stride, v, true)
    else view.setInt32(ptr + i * stride, v, true)
  }
  return ptr
}
function decode(value, type) {
  if (type === 'void') return null
  if (type === 'str') return readRomeoString(instance.memory, value)
  if (type === 'bool') return Boolean(value)
  if (type === 'f64' && !Number.isFinite(value)) throw new Error('Non-finite f64 result cannot be represented in JSON')
  if (typeof type === 'string') return value
  const stride = type.elem === 'f64' ? 8 : 4
  const ptr = value >>> 0
  const view = new DataView(instance.memory.buffer)
  return Array.from({ length: type.length }, (_, i) => {
    const offset = ptr + i * stride
    if (type.elem === 'f64') {
      const v = view.getFloat64(offset, true)
      if (!Number.isFinite(v)) throw new Error('Non-finite f64 result cannot be represented in JSON')
      return v
    }
    const v = view.getInt32(offset, true)
    return type.elem === 'bool' ? Boolean(v) : v
  })
}
async function handle(request) {
  if (request.op === 'load') {
    const source = request.source
    const result = request.file && hasUses(source)
      ? compileProject(request.file, { sourceOverride: source }) : compile(source)
    if (!result.ok) throw new Error(result.errors.map(e => (e.file ? e.file + ':' : '') + e.toString()).join('\n'))
    const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// package' : line).join('\n')
    const parsed = parseStage(clean)
    if (!parsed.ast) throw new Error('Unable to read function signatures')
    const next = {}
    for (const fn of parsed.ast.fns) {
      const params = fn.params.map(p => typeInfo(p.type))
      const ret = typeInfo(fn.ret)
      if (!fn.typeParams.length && params.every(Boolean) && ret) next[fn.name] = { params, ret }
    }
    output = []
    instance = await instantiate(result.wasm, { print: value => output.push(String(value)) })
    signatures = next
    scratch = new Map()
    return { functions: signatures }
  }
  if (request.op === 'batch') {
    if (!Array.isArray(request.rows)) throw new Error('Expected rows')
    const values = [], lines = []
    for (const args of request.rows) {
      const result = await handle({ op: 'call', name: request.name, args })
      values.push(result.value)
      lines.push(...result.output)
    }
    return { values, output: lines }
  }
  if (request.op === 'call') {
    const sig = signatures[request.name]
    if (!instance || !sig || typeof instance[request.name] !== 'function') throw new Error('Unsupported function: ' + request.name)
    if (!Array.isArray(request.args) || request.args.length !== sig.params.length) throw new Error('Argument count mismatch')
    output = []
    const args = sig.params.map((type, i) => encode(request.args[i], type, request.name + ':' + i))
    const value = decode(instance[request.name](...args), sig.ret)
    return { value, output }
  }
  throw new Error('Unknown operation')
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const result = await handle(JSON.parse(line))
    process.stdout.write(JSON.stringify({ ok: true, ...result }) + '\n')
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error.message }) + '\n')
  }
}
