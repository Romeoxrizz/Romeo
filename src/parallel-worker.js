// One synchronous Romeo Wasm function per worker thread.
import { workerData } from 'node:worker_threads'
import { instantiate } from './runner.js'

const control = new Int32Array(workerData.control)
const bytes = new Uint8Array(workerData.control)
function finish(status, value) {
  if (Atomics.load(control, 0) === 3) return
  const encoded = new TextEncoder().encode(status === 2 ? String(value) : JSON.stringify(value))
  if (encoded.length > bytes.length - 16) {
    finish(2, 'task result exceeds the 64 KiB transfer limit')
    return
  }
  bytes.set(encoded, 16)
  Atomics.store(control, 2, encoded.length)
  Atomics.store(control, 0, status)
  Atomics.notify(control, 0)
}

function writeString(exports, value) {
  const encoded = new TextEncoder().encode(value)
  const pointer = exports.__alloc(encoded.length + 4)
  const view = new DataView(exports.memory.buffer)
  view.setInt32(pointer, encoded.length, true)
  new Uint8Array(exports.memory.buffer, pointer + 4, encoded.length).set(encoded)
  return pointer
}
function readString(exports, pointer) {
  const view = new DataView(exports.memory.buffer)
  const length = view.getInt32(pointer, true)
  if (length < 0 || pointer + 4 + length > exports.memory.buffer.byteLength) throw new Error('task returned an invalid string pointer')
  return new TextDecoder().decode(new Uint8Array(exports.memory.buffer, pointer + 4, length))
}

try {
  const exports = await instantiate(workerData.wasm, {
    print: () => { throw new Error('Wasm task workers cannot use Stdio') }
  })
  const fn = exports[workerData.entry]
  if (typeof fn !== 'function') throw new Error(`Task entry is not an exported function: ${workerData.entry}`)
  if (fn.length !== workerData.signature.params.length) throw new Error(`Task entry arity does not match signature: ${workerData.entry}`)
  const args = workerData.args.map((value, index) => workerData.signature.params[index] === 'str' ? writeString(exports, value)
    : workerData.signature.params[index] === 'bool' ? (value ? 1 : 0) : value)
  const raw = fn(...args)
  const result = workerData.signature.result === 'str' ? readString(exports, raw)
    : workerData.signature.result === 'bool' ? Boolean(raw)
      : workerData.signature.result === 'void' ? null : raw
  if (workerData.signature.result === 'i32' && !Number.isInteger(result)) throw new Error(`Task entry must return i32: ${workerData.entry}`)
  if (workerData.signature.result === 'f64' && (typeof result !== 'number' || !Number.isFinite(result))) throw new Error(`Task entry must return finite f64: ${workerData.entry}`)
  if (workerData.signature.result === 'bool' && typeof result !== 'boolean') throw new Error(`Task entry must return bool: ${workerData.entry}`)
  finish(1, result)
} catch (error) {
  finish(2, error?.message ?? String(error))
}
