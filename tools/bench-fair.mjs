import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { cpus, tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { compile, VERSION } from '../src/index.js'
import { instantiate } from '../src/runner.js'

const root = new URL('../', import.meta.url)
const text = path => readFileSync(new URL(path, root), 'utf8')
const workloadDoc = JSON.parse(text('benchmarks/workloads.json'))
const source = text('benchmarks/numeric.romeo')
const compiled = compile(source)
if (!compiled.ok) throw new Error(compiled.errors.map(error => error.message).join('\n'))
const wasm = await instantiate(compiled.wasm, { print() {} })

function jsSum(n) {
  let total = 0
  for (let i = 0; i < n; i++) total += i % 97
  return total
}
function jsFib(n) {
  let a = 0, b = 1
  for (let i = 0; i < n; i++) { const next = (a + b) % 1000003; a = b; b = next }
  return a
}
function jsGcd(n) {
  let total = 0
  for (let i = 1; i <= n; i++) {
    let a = i, b = 97
    while (b !== 0) { const next = a % b; a = b; b = next }
    total += a
  }
  return total
}
const js = { sum: jsSum, fib: jsFib, gcd: jsGcd }
const romeo = { sum: wasm.bench_sum, fib: wasm.bench_fib, gcd: wasm.bench_gcd }

const args = process.argv.slice(2)
let samples = 15, warmups = 4, output
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--samples') samples = Number(args[++i])
  else if (args[i] === '--warmups') warmups = Number(args[++i])
  else if (args[i] === '--output') output = args[++i]
  else throw new Error(`unknown argument: ${args[i]}`)
}
if (!Number.isInteger(samples) || samples < 1 || samples > 1000 ||
    !Number.isInteger(warmups) || warmups < 0 || warmups > 1000) {
  throw new Error('--samples must be 1..1000 and --warmups must be 0..1000')
}

const pythonCommand = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const worker = new URL('./bench_fair_python.py', import.meta.url)
const python = spawn(pythonCommand, ['-B', fileURLToPath(worker)], { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: python.stdout })
const pending = []
lines.on('line', line => {
  const request = pending.shift()
  if (request) request.resolve(JSON.parse(line))
})
let workerError
python.on('error', error => { workerError = error })
python.on('exit', (code, signal) => {
  workerError ??= new Error(`Python benchmark worker exited (${code ?? signal})`)
  for (const request of pending.splice(0)) request.reject(workerError)
})
function pythonCall(name, iterations) {
  return new Promise((resolve, reject) => {
    if (workerError) return reject(workerError)
    pending.push({ resolve, reject })
    python.stdin.write(JSON.stringify({ name, iterations }) + '\n', error => {
      if (error) reject(error)
    })
  })
}

const nativeDir = mkdtempSync(`${tmpdir()}/romeo-fair-`)
const nativeSpecs = [
  { name: 'c', command: process.env.CC || 'cc', args: ['-std=c11', '-O2', '-DNDEBUG', fileURLToPath(new URL('./bench_fair_c.c', import.meta.url)), '-o', `${nativeDir}/bench-c`], binary: `${nativeDir}/bench-c` },
  { name: 'rust', command: process.env.RUSTC || 'rustc', args: ['-O', fileURLToPath(new URL('./bench_fair_rust.rs', import.meta.url)), '-o', `${nativeDir}/bench-rust`], binary: `${nativeDir}/bench-rust` },
  { name: 'go', command: process.env.GO || 'go', versionArgs: ['version'], args: ['build', '-trimpath', '-ldflags=-s -w', '-o', `${nativeDir}/bench-go`, fileURLToPath(new URL('./bench_fair_go.go', import.meta.url))], binary: `${nativeDir}/bench-go` },
]
const nativeWorkers = new Map()
const nativeVersions = {}
for (const spec of nativeSpecs) {
  const version = spawnSync(spec.command, spec.versionArgs ?? ['--version'], { encoding: 'utf8' })
  if (version.error || version.status !== 0) { nativeVersions[spec.name] = null; continue }
  const build = spawnSync(spec.command, spec.args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (build.error || build.status !== 0) throw new Error(`${spec.name} benchmark build failed: ${build.stderr || build.error?.message}`)
  nativeVersions[spec.name] = (version.stdout + version.stderr).trim().split('\n')[0]
  const child = spawn(spec.binary, [], { stdio: ['pipe', 'pipe', 'inherit'] })
  const queue = []
  const childLines = createInterface({ input: child.stdout })
  childLines.on('line', line => {
    const item = queue.shift()
    if (item) {
      const [value, ms] = line.trim().split(/\s+/).map(Number)
      item.resolve({ value, ms })
    }
  })
  let failed
  child.on('error', error => { failed = error })
  child.on('exit', (code, signal) => {
    failed ??= new Error(`${spec.name} benchmark worker exited (${code ?? signal})`)
    for (const item of queue.splice(0)) item.reject(failed)
  })
  nativeWorkers.set(spec.name, { child, call(name, iterations) {
    return new Promise((resolve, reject) => {
      if (failed) return reject(failed)
      queue.push({ resolve, reject })
      child.stdin.write(`${name} ${iterations}\n`, error => { if (error) reject(error) })
    })
  } })
}

function measured(fn, name, iterations) {
  const start = performance.now()
  const value = fn(iterations)
  return { value, ms: performance.now() - start, name, iterations }
}
function seeded(seed) {
  let state = seed >>> 0 || 1
  return max => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5
    return (state >>> 0) % max
  }
}
function shuffled(items, random) {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}
const random = seeded(0x524f4d45)
const runtimeNames = ['romeo_wasm', 'javascript_node', 'python', ...nativeWorkers.keys()]
async function sampleRuntime(runtime, funcs, name, iterations) {
  if (runtime === 'python') return pythonCall(name, iterations)
  if (nativeWorkers.has(runtime)) return nativeWorkers.get(runtime).call(name, iterations)
  return measured(funcs[runtime], name, iterations)
}
const results = []
try {
  for (const workload of workloadDoc.workloads) {
    const { name, iterations } = workload
    const funcs = { romeo_wasm: romeo[name], javascript_node: js[name] }
    const expected = funcs.javascript_node(iterations)
    const checks = {}
    for (const runtime of runtimeNames) checks[runtime] = runtime === 'romeo_wasm' || runtime === 'javascript_node'
      ? { value: funcs[runtime](iterations) } : await sampleRuntime(runtime, funcs, name, iterations)
    for (const [runtime, check] of Object.entries(checks)) if (check.error || check.value !== expected)
      throw new Error(`${name}: ${runtime} result differs from JavaScript (${check.error ?? check.value} vs ${expected})`)
    for (let i = 0; i < warmups; i++) for (const runtime of shuffled(runtimeNames, random)) {
      const sample = await sampleRuntime(runtime, funcs, name, iterations)
      if (sample.value !== expected) throw new Error(`${name}: ${runtime} warmup result mismatch`)
    }
    const times = Object.fromEntries(runtimeNames.map(runtime => [runtime, []]))
    for (let i = 0; i < samples; i++) for (const runtime of shuffled(runtimeNames, random)) {
      const sample = await sampleRuntime(runtime, funcs, name, iterations)
      if (sample.error) throw new Error(`${name}: Python worker: ${sample.error}`)
      if (sample.value !== expected) throw new Error(`${name}: ${runtime} result mismatch`)
      times[runtime].push(sample.ms)
    }
    const mediansMs = Object.fromEntries(runtimeNames.map(runtime => {
      const values = [...times[runtime]].sort((a, b) => a - b)
      return [runtime, values[Math.floor(values.length / 2)]]
    }))
    results.push({ name, iterations, algorithm: workload.algorithm, result: expected, mediansMs, rawMilliseconds: times })
  }
} finally {
  python.stdin.end()
  python.kill()
  for (const { child } of nativeWorkers.values()) { child.stdin.end(); child.kill() }
  rmSync(nativeDir, { recursive: true, force: true })
}

const sha256 = value => createHash('sha256').update(value).digest('hex')
const compilerHash = createHash('sha256')
for (const file of readdirSync(new URL('../src/', import.meta.url)).filter(file => file.endsWith('.js')).sort()) {
  compilerHash.update(file).update('\0').update(readFileSync(new URL(`../src/${file}`, import.meta.url)))
}
const report = {
  schema: 'romeo-fair-benchmark-1',
  capturedAt: new Date().toISOString(),
  machine: {
    platform: process.platform,
    arch: process.arch,
    osRelease: process.report.getReport().header.osRelease,
    cpu: cpus()[0]?.model ?? 'unknown',
    logicalCpus: cpus().length
  },
  runtimes: { romeo: VERSION, node: process.version, python: null, ...nativeVersions },
  protocol: {
    workloads: 'same algorithm and iteration counts in benchmarks/numeric.romeo and each language implementation in tools/bench_fair_*',
    warmupsPerRuntimePerWorkload: warmups,
    samplesPerRuntimePerWorkload: samples,
    nativeCompilerFlags: { c: ['-std=c11', '-O2', '-DNDEBUG'], rust: ['-O'], go: ['build', '-trimpath', '-ldflags=-s -w'] },
    order: 'deterministically shuffled per sample; no compilation or process startup included in workload timings',
    validation: 'every runtime result is checked for exact equality before and after timing'
  },
  sourceSha256: {
    workloads: sha256(text('benchmarks/workloads.json')),
    romeo: sha256(source),
    compilerSources: compilerHash.digest('hex'),
    javascriptHarness: sha256(text('tools/bench-fair.mjs')),
    pythonWorker: sha256(text('tools/bench_fair_python.py')),
    cWorker: sha256(text('tools/bench_fair_c.c')),
    rustWorker: sha256(text('tools/bench_fair_rust.rs')),
    goWorker: sha256(text('tools/bench_fair_go.go'))
  },
  wasmBytes: compiled.wasm.byteLength,
  results
}
// Python version is obtained independently of timed samples.
const versionProbe = spawn(pythonCommand, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] })
let versionText = ''
for await (const chunk of versionProbe.stdout) versionText += chunk
for await (const chunk of versionProbe.stderr) versionText += chunk
report.runtimes.python = versionText.trim()

const serialized = JSON.stringify(report, null, 2) + '\n'
if (output) writeFileSync(output, serialized, { flag: 'wx' })
process.stdout.write(serialized)
