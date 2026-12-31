import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { compileProject } from '../src/project.js'
import { instantiate } from '../src/runner.js'

const count = Number(process.argv[2] ?? 2), epochs = Number(process.argv[3] ?? 300)
if (![1, 2, 4].includes(count) || !Number.isInteger(epochs) || epochs < 1)
  throw new Error('Usage: distributed-ai.mjs [workers: 1|2|4] [epochs]')
const file = fileURLToPath(new URL('../examples/distributed_gradient.romeo', import.meta.url))
const result = compileProject(file)
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const serial = await instantiate(result.wasm)
const workers = Array.from({ length: count }, () =>
  new Worker(new URL('./gradient-worker.mjs', import.meta.url), { workerData: { wasm: result.wasm } }))
const shards = workers.map((_, i) => ({ start: i * 32 / count, end: (i+1) * 32 / count }))
async function gradients(w, b) {
  return Promise.all(workers.map(async (worker, i) => {
    const response = once(worker, 'message')
    worker.postMessage({ w, b, ...shards[i] })
    return (await response)[0]
  }))
}
function average(values) {
  return values.reduce((sum, g, i) => {
    const fraction = (shards[i].end - shards[i].start) / 32
    return { w: sum.w + g.w * fraction, b: sum.b + g.b * fraction }
  }, { w: 0, b: 0 })
}
try {
  let w = 0, b = 0, sw = 0, sb = 0
  const start = performance.now()
  for (let epoch = 0; epoch < epochs; epoch++) {
    const g = average(await gradients(w, b))
    w -= 0.05 * g.w; b -= 0.05 * g.b
    // Serial reference uses the same shards and identical optimizer steps.
    const reference = average(shards.map(s => ({
      w: serial.shard_gradient(sw, sb, s.start, s.end, 0),
      b: serial.shard_gradient(sw, sb, s.start, s.end, 1)
    })))
    sw -= 0.05 * reference.w; sb -= 0.05 * reference.b
  }
  const loss = serial.training_loss(w, b), difference = Math.max(Math.abs(w-sw), Math.abs(b-sb))
  if (!Number.isFinite(loss) || difference > 1e-10) throw new Error('Distributed result differs from serial')
  console.log(JSON.stringify({ workers: count, epochs, weight: w, bias: b, loss, serialDifference: difference,
    elapsedMs: performance.now() - start, note: 'Elapsed includes serial reference verification and worker startup.' }, null, 2))
} finally { await Promise.all(workers.map(worker => worker.terminate())) }
