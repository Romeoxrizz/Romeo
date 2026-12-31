// Local microbenchmarks. Compare identical integer workloads in Romeo/Wasm and JS.
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'
import { compile, VERSION } from '../src/index.js'
import { instantiate } from '../src/runner.js'

const source = readFileSync(new URL('../benchmarks/numeric.romeo', import.meta.url), 'utf8')
const start = performance.now()
const compiled = compile(source)
const compileMs = performance.now() - start
if (!compiled.ok) throw new Error(compiled.errors.map(e => e.message).join('\n'))
const before = performance.now()
const wasm = await instantiate(compiled.wasm, { print() {} })
const instantiateMs = performance.now() - before

function sum(n) {
  let total = 0
  for (let i = 0; i < n; i++) total = (total + i % 97) | 0
  return total
}
function fib(n) {
  let a = 0, b = 1
  for (let i = 0; i < n; i++) {
    const next = (a + b) % 1000003
    a = b
    b = next
  }
  return a
}
function gcd(n) {
  let total = 0
  for (let i = 1; i <= n; i++) {
    let a = i, b = 97
    while (b !== 0) { const next = a % b; a = b; b = next }
    total = (total + a) | 0
  }
  return total
}
const workloads = [
  ['sum', 1000000, wasm.bench_sum, sum],
  ['fib', 1000000, wasm.bench_fib, fib],
  ['gcd', 100000, wasm.bench_gcd, gcd],
]
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
function timed(fn, n) {
  const t = performance.now()
  const value = fn(n)
  return { ms: performance.now() - t, value }
}
const results = []
for (const [name, n, romeo, js] of workloads) {
  const expected = js(n)
  for (let i = 0; i < 4; i++) {
    if (romeo(n) !== expected || js(n) !== expected) throw new Error(name + ': result mismatch')
  }
  const times = { romeo: [], js: [] }
  for (let i = 0; i < 9; i++) {
    for (const [key, fn] of (i % 2 ? [['js', js], ['romeo', romeo]] : [['romeo', romeo], ['js', js]])) {
      const sample = timed(fn, n)
      if (sample.value !== expected) throw new Error(name + ': result mismatch')
      times[key].push(sample.ms)
    }
  }
  const romeoMs = median(times.romeo), jsMs = median(times.js)
  results.push({ name, n, result: expected, romeoMs, jsMs, jsOverRomeo: jsMs / romeoMs })
}
const report = {
  romeo: VERSION, node: process.version, platform: process.platform, arch: process.arch,
  wasmBytes: compiled.wasm.byteLength, gzipBytes: gzipSync(compiled.wasm).byteLength,
  compileMs, instantiateMs, samples: 9, warmups: 4, results,
}
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2))
else {
  console.log('Romeo ' + VERSION + ' / Node ' + process.version + ' / ' + process.platform + ' ' + process.arch)
  console.log('Wasm: ' + report.wasmBytes + ' bytes, gzip: ' + report.gzipBytes + ' bytes')
  console.log('Compile: ' + compileMs.toFixed(2) + ' ms, instantiate: ' + instantiateMs.toFixed(2) + ' ms')
  for (const r of results) console.log(r.name + ': Romeo ' + r.romeoMs.toFixed(2) +
    ' ms, JS ' + r.jsMs.toFixed(2) + ' ms, JS/Romeo ' + r.jsOverRomeo.toFixed(2) + 'x')
}
