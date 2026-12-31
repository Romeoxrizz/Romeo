import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, cpus, platform, arch } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { emitC } from '../src/native-c.js'
import { compile } from '../src/pipeline.js'
import { instantiate } from '../src/runner.js'

const source = `fn workload(seed: i32) -> i32 {
  let total = 0
  let i = 0
  while i < 1000 {
    total += i + seed
    i += 1
  }
  return total
}
fn main() -> i32 { return 0 }
`
const iterations = 10000, samples = 5, warmup = 100
const dir = mkdtempSync(join(tmpdir(), 'romeo-bench-'))
function run(command, args) {
  const p = spawnSync(command, args, { encoding: 'utf8' })
  if (p.error || p.status !== 0) throw new Error(p.error?.message || p.stderr || command + ' failed')
  return p.stdout
}
const median = a => [...a].sort((x,y) => x-y)[Math.floor(a.length/2)]
try {
  let c = emitC(source)
  const entry = 'int main(void) { return rf_main(); }'
  if (!c.includes(entry)) throw new Error('Native entry point not found')
  c = c.replace(entry, `#include <time.h>
static double now_ms(void) {
  struct timespec ts; timespec_get(&ts, TIME_UTC);
  return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1000000.0;
}
int main(void) {
  int32_t (*volatile call)(int32_t) = rf_workload;
  int32_t result = 0;
  for (int i = 0; i < ${warmup}; ++i) result = call(i % 8);
  for (int s = 0; s < ${samples}; ++s) {
    double start = now_ms();
    for (int i = 0; i < ${iterations}; ++i) result = call(i % 8);
    printf("%.9f %d\\n", (now_ms() - start) * 1000000.0 / ${iterations}, result);
  }
  return 0;
}`)
  const file = join(dir, 'bench.c'), exe = join(dir, 'bench')
  writeFileSync(file, c)
  const cc = process.env.CC || 'cc'
  run(cc, ['-std=c11', '-O3', file, '-lm', '-o', exe])
  const native = run(exe, []).trim().split('\n').map(line => line.split(' ').map(Number))
  const wasm = compile(source)
  if (!wasm.ok) throw new Error('Wasm compilation failed')
  const instance = await instantiate(wasm.wasm)
  const call = instance.workload
  let result
  for (let i = 0; i < warmup; i++) result = call(i % 8)
  const times = []
  for (let s = 0; s < samples; s++) {
    const start = performance.now()
    for (let i = 0; i < iterations; i++) result = call(i % 8)
    times.push((performance.now() - start) * 1e6 / iterations)
  }
  if (native.some(([, value]) => value !== result)) throw new Error('Backend results differ')
  console.log(JSON.stringify({ status: 'passed', scope: 'CPU microbenchmark',
    platform: platform(), arch: arch(), cpu: cpus()[0]?.model, node: process.version,
    compiler: run(cc, ['--version']).split('\n')[0], iterations, samples, warmup, result,
    nativeMedianNs: median(native.map(([ns]) => ns)), wasmMedianNs: median(times),
    nativeSamplesNs: native.map(([ns]) => ns), wasmSamplesNs: times,
    note: 'Different compilers and clocks; excludes compilation and process startup. One scalar workload with varying inputs; optimizers may transform loops.' }, null, 2))
} finally { rmSync(dir, { recursive: true, force: true }) }
