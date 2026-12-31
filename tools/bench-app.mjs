import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { cpus, totalmem } from 'node:os'
import { compile } from '../src/index.js'
import { instantiate } from '../src/runner.js'
const source = readFileSync(new URL('../benchmarks/game_loop.romeo', import.meta.url), 'utf8')
const result = compile(source)
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const wasm = await instantiate(result.wasm)
function simulate(steps) {
  let x = 0, velocity = 1
  for (let i = 0; i < steps; i++) {
    x += velocity * 0.016
    if (x > 100) { x = 100; velocity = -velocity }
    else if (x < 0) { x = 0; velocity = -velocity }
  }
  return x
}
const steps = 10000000
const expected = simulate(steps)
function measure(fn) {
  for (let i = 0; i < 3; i++) if (fn(steps) !== expected) throw new Error('Result mismatch')
  const samples = []
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    const value = fn(steps)
    samples.push(performance.now() - start)
    if (value !== expected) throw new Error('Result mismatch')
  }
  return samples.sort((a,b) => a-b)[3]
}
console.log(JSON.stringify({ platform: process.platform, arch: process.arch, node: process.version,
  cpu: cpus()[0]?.model, memoryBytes: totalmem(), steps, result: expected,
  wasmBytes: result.wasm.length, romeoMs: measure(wasm.simulate), jsMs: measure(simulate) }, null, 2))
