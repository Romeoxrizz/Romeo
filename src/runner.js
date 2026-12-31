// Runs a compiled Romeo module in a JS host. Works in Node, Bun and browsers.
//
// Imports (env): print_i32, print_f64, print_bool, print_str, i32_to_str, f64_to_str,
// bool_to_str, out_of_bounds, str_cmp, str_contains, str_starts_with, str_ends_with,
// str_index_of, str_slice.
// A string is a wasm pointer to [len:i32][bytes] in the module's exported memory. The 0.4
// string helpers work on raw bytes (no UTF-8 assumptions); to_str and slice allocate their
// results through the module's exported __alloc function.

export async function instantiate(bytes, { print = (v) => console.log(v), host = {} } = {}) {
  let exports = null
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  // Raw bytes of a string as a view on the current memory. Callers must re-read any view
  // after an allocation, because __alloc may grow (and detach) memory.
  const bytesOf = (ptr) => {
    const buffer = exports.memory.buffer
    const len = new DataView(buffer).getInt32(ptr, true)
    return new Uint8Array(buffer, ptr + 4, len)
  }

  const readString = (ptr) => decoder.decode(bytesOf(ptr))

  const writeBytes = (bytes) => {
    const ptr = exports.__alloc(4 + bytes.length) >>> 0
    if (!ptr) throw new Error('romeo: out of memory building a string')
    const buffer = exports.memory.buffer
    new DataView(buffer).setInt32(ptr, bytes.length, true)
    new Uint8Array(buffer, ptr + 4, bytes.length).set(bytes)
    return ptr
  }

  const writeString = (text) => writeBytes(encoder.encode(text))

  // First index of `needle` in `hay` at or after `from`, or -1. An empty needle is found at 0.
  const findBytes = (hay, needle, from) => {
    const last = hay.length - needle.length
    outer: for (let i = from; i <= last; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (hay[i + j] !== needle[j]) continue outer
      }
      return i
    }
    return -1
  }

  const startsAt = (hay, needle, at) => {
    if (at < 0 || at + needle.length > hay.length) return false
    for (let i = 0; i < needle.length; i++) {
      if (hay[at + i] !== needle[i]) return false
    }
    return true
  }

  // Byte-wise (unsigned) lexicographic order: -1, 0 or 1.
  const cmpBytes = (a, b) => {
    const n = Math.min(a.length, b.length)
    for (let i = 0; i < n; i++) {
      if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
    }
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1
  }

  const imports = {
    env: {
      poll_key: () => typeof host.poll_key === 'function' ? host.poll_key() | 0 : -1,
      read_key: () => {
        if (typeof host.read_key !== 'function') throw new Error('read_key requires a host input provider')
        return host.read_key() | 0
      },
      write_char: value => print(String.fromCharCode(value & 255)),
      read_source: () => {
        if (typeof host.read_source !== 'function') throw new Error('read_source requires a host input provider')
        const value = host.read_source()
        if (typeof value !== 'string') throw new Error('read_source must return a string')
        return writeString(value)
      },
      host_call: (name, payload) => {
        const operation = readString(name)
        if (typeof host[operation] !== 'function') throw new Error('Unknown host function: ' + operation)
        const result = host[operation](JSON.parse(readString(payload)))
        if (result && typeof result.then === 'function') throw new Error('Host functions must return synchronously')
        const json = JSON.stringify(result)
        if (json === undefined) throw new Error('Host function must return a JSON value')
        return writeString(json)
      },
      parse_i32: ptr => {
        const text = readString(ptr).trim()
        if (!/^[+-]?\d+$/.test(text)) throw new Error('Invalid i32: ' + text)
        const value = Number(text)
        if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)
          throw new Error('i32 out of range: ' + text)
        return value | 0
      },
      parse_f64: ptr => {
        const text = readString(ptr).trim()
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(Number(text)))
          throw new Error('Invalid f64: ' + text)
        return Number(text)
      },
      parse_bool: ptr => {
        const text = readString(ptr).trim()
        if (text !== 'true' && text !== 'false') throw new Error('Invalid bool: ' + text)
        return text === 'true' ? 1 : 0
      },
      json_quote: ptr => writeString(JSON.stringify(readString(ptr))),
      json_unquote: ptr => {
        const value = JSON.parse(readString(ptr))
        if (typeof value !== 'string') throw new Error('Expected a JSON string')
        return writeString(value)
      },
      json_get: (ptr, key) => {
        const value = JSON.parse(readString(ptr)), name = readString(key)
        if (value === null || typeof value !== 'object' || !Object.hasOwn(value, name))
          throw new Error('JSON key not found: ' + name)
        return writeString(JSON.stringify(value[name]))
      },
      print_i32: (v) => { print(String(v | 0)) },
      print_f64: (v) => { print(String(v)) },
      print_bool: (v) => { print(v ? 'true' : 'false') },
      print_str: (ptr) => { print(readString(ptr)) },
      i32_to_str: (v) => writeString(String(v | 0)),
      f64_to_str: (v) => writeString(String(v)),
      bool_to_str: (v) => writeString(v ? 'true' : 'false'),
      out_of_bounds: (index, len) => {
        throw new Error(`index out of bounds: the length is ${len | 0} but the index is ${index | 0}`)
      },
      str_cmp: (a, b) => cmpBytes(bytesOf(a), bytesOf(b)),
      str_contains: (s, sub) => (findBytes(bytesOf(s), bytesOf(sub), 0) >= 0 ? 1 : 0),
      str_starts_with: (s, prefix) => (startsAt(bytesOf(s), bytesOf(prefix), 0) ? 1 : 0),
      str_ends_with: (s, suffix) => {
        const hay = bytesOf(s)
        const needle = bytesOf(suffix)
        return needle.length <= hay.length && startsAt(hay, needle, hay.length - needle.length) ? 1 : 0
      },
      str_index_of: (s, sub) => findBytes(bytesOf(s), bytesOf(sub), 0) | 0,
      str_slice: (s, start, end) => {
        start |= 0
        end |= 0
        const hay = bytesOf(s)
        if (start < 0 || end < start || end > hay.length) {
          throw new Error(`slice out of bounds: start ${start}, end ${end}, length ${hay.length}`)
        }
        return writeBytes(hay.slice(start, end)) // slice() copies before __alloc can detach hay
      },
    },
  }

  const { instance } = await WebAssembly.instantiate(bytes, imports)
  exports = instance.exports
  return exports
}

export async function run(bytes, { print, entry = 'main', host } = {}) {
  const exports = await instantiate(bytes, { print, host })
  if (typeof exports[entry] !== 'function') {
    const names = Object.keys(exports).filter((n) => !n.startsWith('__') && n !== 'memory').join(', ') || '(none)'
    throw new Error(`no function named '${entry}' to run (exported: ${names})`)
  }
  exports[entry]()
  return exports
}

export function formatErrors(errors) {
  return errors.map((e) => (e.file ? e.file + ':' : '') + (typeof e.line === 'number' && e.line > 0 ? `${e.line}:${e.col}: ${e.message}` : e.message)).join('\n')
}
