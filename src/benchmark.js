// Benchmark a pure zero-argument Romeo function in a warm Wasm instance.
import { performance } from 'node:perf_hooks'
import { parseStage } from './pipeline.js'
import { instantiate } from './runner.js'

export async function benchmark(source, wasm, { entry = 'main', iterations = 10000, warmup = 100, samples = 5 } = {}) {
  if (![iterations, warmup, samples].every(Number.isInteger) || iterations < 1 ||
      warmup < 0 || samples < 1 || samples > 1000)
    throw new Error('Invalid benchmark counts')
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  const fn = parsed.ast?.fns.find(f => f.name === entry)
  if (!fn || fn.params.length || fn.typeParams.length || fn.needs.length ||
      ![null, 'i32', 'f64', 'bool'].includes(fn.ret))
    throw new Error('Benchmark requires a pure zero-argument function returning a scalar or void')
  const instance = await instantiate(wasm)
  const call = instance[entry]
  for (let i = 0; i < warmup; i++) call()
  const times = []
  let result
  for (let s = 0; s < samples; s++) {
    const start = performance.now()
    for (let i = 0; i < iterations; i++) result = call()
    times.push((performance.now() - start) * 1e6 / iterations)
  }
  times.sort((a,b) => a-b)
  return { entry, iterations, warmup, samples, medianNsPerCall: times[Math.floor(times.length / 2)],
    p95NsPerCall: times[Math.ceil(times.length * 0.95) - 1], result: result ?? null,
    note: 'Warm Wasm calls; compilation and instantiation excluded. Percentiles are across batch averages.' }
}
