import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, cpus, platform, arch } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { compile, checkSource, VERSION } from '../src/index.js'
import { compileProject } from '../src/project.js'
import { checkIncremental } from '../src/incremental.js'
import { verifyAgentFile, agentContext } from '../src/agent.js'
import { instantiate } from '../src/runner.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'romeo-speed-'))
const results = []
const warmup = 3, samples = 12
function summarize(times) {
  const sorted = [...times].sort((a,b) => a-b)
  const n = sorted.length
  const round = x => Math.round(x * 1000) / 1000
  return { samples: n, medianMs: round((sorted[(n-1)>>1] + sorted[n>>1]) / 2),
    p95Ms: round(sorted[Math.ceil(n * .95) - 1]), minMs: round(sorted[0]), maxMs: round(sorted[n-1]) }
}
async function measure(name, operation, { count = samples, pre = warmup } = {}) {
  for (let i = 0; i < pre; i++) await operation()
  const times = []
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    await operation()
    times.push(performance.now() - start)
  }
  results.push({ name, ...summarize(times) })
}
function checked(result) {
  if (!result.ok) throw new Error(JSON.stringify(result.errors ?? result.diagnostics))
  return result
}
function cli(args) {
  const child = spawnSync(process.execPath, [join(root, 'src/cli.js'), ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (child.error || child.status !== 0) throw new Error(child.error?.message || child.stderr || 'CLI failed')
  return child.stdout
}
try {
  const hello = 'fn add(a: i32, b: i32) -> i32 { a + b }\nfn test_add() -> bool { add(2, 3) == 5 }\nfn main() -> i32 { add(2, 3) }\n'
  const ai = readFileSync(join(root, 'examples/ai_properties.romeo'), 'utf8')
  const aiFile = join(dir, 'ai.romeo')
  writeFileSync(aiFile, ai)
  const large = Array.from({ length: 500 }, (_, i) => 'fn func_' + i + '(x: i32) -> i32 { x + ' + i + ' }').join('\n') +
    '\nfn test_large() -> bool { func_499(1) == 500 }\nfn main() -> i32 { func_499(1) }\n'
  const largeFile = join(dir, 'large.romeo')
  writeFileSync(largeFile, large)
  await measure('in-process simple type check', () => checked(checkSource(hello)))
  await measure('in-process simple compile to Wasm', () => checked(compile(hello)))
  await measure('in-process 500-function type check', () => checked(checkSource(large)))
  await measure('in-process 500-function compile to Wasm', () => checked(compile(large)), { count: 8, pre: 2 })
  await measure('in-process AI package compile to Wasm', () => checked(compileProject(aiFile)))
  await measure('agent verify AI property 100 cases, in-process', () => verifyAgentFile(aiFile).then(checked))
  await measure('agent context AI, in-process', () => agentContext('ai'))
  const first = checkIncremental(largeFile, large)
  if (!first.ok) throw new Error('Initial incremental check failed')
  await measure('cached 500-function check, in-process', () => {
    const r = checked(checkIncremental(largeFile, large))
    if (!r.cached) throw new Error('Expected a cache hit')
  })
  await measure('changed 500-function check, in-process', () => {
    const r = checked(checkIncremental(largeFile, large + '\n// revision ' + Math.random()))
    if (r.cached) throw new Error('Expected a cache miss')
  }, { count: 8, pre: 2 })
  const wasm = checked(compile(hello)).wasm
  await measure('Wasm instantiation only', () => instantiate(wasm))
  const instance = await instantiate(wasm)
  await measure('Wasm main call only', () => {
    if (instance.main() !== 5) throw new Error('Wrong result')
  }, { count: 1000, pre: 20 })
  await measure('CLI process startup + version', () => cli(['version']), { count: 8, pre: 1 })
  await measure('CLI process + AI verify 100 cases', () => {
    const r = JSON.parse(cli(['agent', 'verify', aiFile]))
    if (!r.ok || !r.tested) throw new Error('Verification failed')
  }, { count: 8, pre: 1 })
  const blood = spawnSync('blood', ['--version'], { encoding: 'utf8' })
  console.log(JSON.stringify({ version: VERSION, timestampUtc: new Date().toISOString(),
    machine: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, node: process.version },
    methodology: 'Wall-clock latency on this machine. In-process tests reuse Node; CLI measurements include process startup. Results vary by machine and workload.',
    blood: blood.error?.code === 'ENOENT' ? 'not installed' : blood.status === 0 ? blood.stdout.trim() : 'unavailable',
    results }, null, 2))
} finally { rmSync(dir, { recursive: true, force: true }) }
