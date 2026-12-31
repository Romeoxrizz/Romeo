import { parentPort, workerData } from 'node:worker_threads'
import { instantiate } from '../src/runner.js'
const module = await instantiate(workerData.wasm)
parentPort.on('message', ({ w, b, start, end }) => {
  parentPort.postMessage({
    w: module.shard_gradient(w, b, start, end, 0),
    b: module.shard_gradient(w, b, start, end, 1)
  })
})
