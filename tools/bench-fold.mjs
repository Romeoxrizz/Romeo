import { performance } from 'node:perf_hooks'
import { parseStage, checkStage } from '../src/pipeline.js'
import { emitWasm } from '../src/wasm.js'
import { instantiate } from '../src/runner.js'

const source = `fn calculate(n: i32) -> i32 {
  let total = 0
  let i = 0
  while i < n {
    total += (3 * 7 + 5) * 2
    i += 1
  }
  total
}`
const parsed = parseStage(source)
const checked = checkStage(parsed.ast)
if (checked.errors.length) throw new Error('Compilation failed')
const builds = {}
for (const enabled of [false, true]) {
  const bytes = emitWasm(parsed.ast, { foldConstants: enabled })
  builds[enabled ? 'optimized' : 'baseline'] = { bytes, wasm: await instantiate(bytes) }
}

const numberOption = (name, fallback) => {
  const at = process.argv.indexOf(name)
  if (at < 0) return fallback
  const value = Number(process.argv[at + 1])
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) throw new Error(`${name} needs an i32 positive integer`)
  return value
}
const iterations = numberOption('--iterations', 10_000_000)
const samples = numberOption('--samples', 15)
const warmup = 2
const expected = Math.imul(52, iterations)
for (const build of Object.values(builds)) for (let i = 0; i < warmup; i++) {
  if (build.wasm.calculate(iterations) !== expected) throw new Error('Result mismatch before timing')
}

const timings = { baseline: [], optimized: [] }
for (let i = 0; i < samples; i++) {
  // Alternate order to reduce systematic warmup and clock-order bias.
  const order = i % 2 ? ['optimized', 'baseline'] : ['baseline', 'optimized']
  for (const key of order) {
    const start = performance.now()
    const result = builds[key].wasm.calculate(iterations)
    const elapsedMs = performance.now() - start
    if (result !== expected) throw new Error(`${key} result mismatch: ${result}`)
    timings[key].push(elapsedMs)
  }
}
function summary(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return { medianMs: sorted[Math.floor(sorted.length / 2)], minMs: sorted[0], samplesMs: values }
}
const baseline = summary(timings.baseline), optimized = summary(timings.optimized)
process.stdout.write(JSON.stringify({
  workload: '10 million loop iterations with a repeated literal arithmetic tree',
  runtime: process.version,
  platform: `${process.platform}-${process.arch}`,
  iterations, warmup, samples,
  result: expected,
  baseline: { bytes: builds.baseline.bytes.length, ...baseline },
  optimized: { bytes: builds.optimized.bytes.length, ...optimized },
  byteReduction: builds.baseline.bytes.length - builds.optimized.bytes.length,
  medianSpeedup: baseline.medianMs / optimized.medianMs,
  note: 'Single synthetic workload; rerun on target hardware. Timing is observational and is not a performance guarantee.'
}, null, 2) + '\n')
