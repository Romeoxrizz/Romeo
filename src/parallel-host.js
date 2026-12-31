// Node host adapter for concurrent execution of scalar Romeo Wasm functions.
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'

const workerFile = fileURLToPath(new URL('./parallel-worker.js', import.meta.url))
const RESULT_BYTES = 65_536

function makeControl() { return new SharedArrayBuffer(16 + RESULT_BYTES) }
function waitFor(record, timeoutMs) {
  const state = new Int32Array(record.control)
  const result = Atomics.wait(state, 0, 0, timeoutMs)
  if (result === 'timed-out' && Atomics.compareExchange(state, 0, 0, 3) === 0) {
    void record.worker.terminate()
    Atomics.notify(state, 0)
  }
  const status = Atomics.load(state, 0)
  if (status === 0) throw new Error('Wasm task wait timed out')
  if (status === 3) throw new Error('Wasm task was cancelled')
  const length = Math.min(Atomics.load(state, 2), RESULT_BYTES)
  const payload = new TextDecoder().decode(new Uint8Array(record.control, 16, length))
  if (status === 2) throw new Error(`Wasm task failed: ${payload}`)
  return JSON.parse(payload)
}

function parseSignature(signature) {
  if (typeof signature !== 'string') throw new TypeError('task signature must be a string')
  const match = /^([a-z0-9_,]*)->(i32|f64|bool|str|void)$/.exec(signature)
  if (!match) throw new TypeError('task signature must look like i32,f64->f64 (use void for no result)')
  const params = match[1] ? match[1].split(',') : []
  if (params.some(type => !['i32', 'f64', 'bool', 'str'].includes(type)))
    throw new TypeError('task parameters must be i32, f64, bool or str')
  return { params, result: match[2] }
}

/**
 * Return host_call functions that run typed scalar Romeo exports in separate
 * Node worker threads. Join is synchronous because Romeo Wasm calls are
 * synchronous. Calling `close()` cancels all unfinished tasks.
 */
export function createParallelWasmHost(wasm, { timeoutMs = 30_000 } = {}) {
  if (!(wasm instanceof Uint8Array) && !(wasm instanceof ArrayBuffer)) throw new TypeError('wasm must be bytes')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError('timeoutMs must be a positive integer')
  const bytes = wasm instanceof Uint8Array ? wasm.slice() : new Uint8Array(wasm.slice(0))
  const tasks = new Map()
  let nextId = 1
  function get(handle) {
    const task = tasks.get(handle)
    if (!task) throw new Error(`Unknown Wasm task handle: ${handle}`)
    return task
  }
  const host = {
    task_spawn: ({ entry, signature, args }) => {
      if (typeof entry !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry)) throw new TypeError('task entry must be a Romeo function name')
      const spec = parseSignature(signature)
      if (!Array.isArray(args) || args.length !== spec.params.length) throw new TypeError(`task expects ${spec.params.length} arguments`)
      args.forEach((arg, index) => {
        const type = spec.params[index]
        const valid = type === 'i32' ? Number.isInteger(arg) && arg >= -2147483648 && arg <= 2147483647
          : type === 'f64' ? typeof arg === 'number' && Number.isFinite(arg)
            : type === 'bool' ? typeof arg === 'boolean' : typeof arg === 'string'
        if (!valid) throw new TypeError(`task argument ${index + 1} must be ${type}`)
      })
      let id = nextId++
      if (nextId > 2147483647) nextId = 1
      while (tasks.has(id)) { id = nextId++; if (nextId > 2147483647) nextId = 1 }
      const control = makeControl()
      const worker = new Worker(workerFile, { workerData: { wasm: bytes, entry, args, signature: spec, control } })
      tasks.set(id, { control, worker, joined: false })
      return id
    },
    task_join: ({ handle }) => {
      const task = get(handle)
      if (task.joined) throw new Error(`Wasm task already joined: ${handle}`)
      try { return waitFor(task, timeoutMs) }
      finally { task.joined = true; tasks.delete(handle) }
    },
    task_cancel: ({ handle }) => {
      const task = get(handle)
      const state = new Int32Array(task.control)
      const cancelled = Atomics.compareExchange(state, 0, 0, 3) === 0
      if (cancelled) { Atomics.notify(state, 0); void task.worker.terminate() }
      return cancelled
    },
    task_wait_all: () => {
      let completed = 0
      const errors = []
      for (const [handle, task] of [...tasks]) {
        if (task.joined) continue
        try { waitFor(task, timeoutMs); completed++ }
        catch (error) { errors.push(error) }
        finally { task.joined = true; tasks.delete(handle) }
      }
      if (errors.length) throw new AggregateError(errors, `${errors.length} Wasm task${errors.length === 1 ? '' : 's'} failed`)
      return completed
    }
  }
  return {
    host,
    close: async () => {
      for (const task of tasks.values()) Atomics.compareExchange(new Int32Array(task.control), 0, 0, 3)
      await Promise.all([...tasks.values()].map(task => task.worker.terminate()))
      tasks.clear()
    }
  }
}
