// Reproducible collection workload. Each Wasm sample gets a fresh instance.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, cpus, platform, arch } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { compileProject } from '../src/project.js'
import { emitProjectC } from '../src/native-c.js'
import { instantiate } from '../src/runner.js'

const args = process.argv.slice(2)
const sizes = (args[0] ?? '1000,10000').split(',').map(Number)
const samples = Number(args[1] ?? 3)
if (sizes.some(n => !Number.isInteger(n) || n < 1 || n > 100000) ||
    !Number.isInteger(samples) || samples < 1 || samples > 20)
  throw new Error('Usage: node tools/bench-collections.mjs [sizes 1..100000] [samples 1..20]')
const entry = fileURLToPath(new URL('../benchmarks/collections_workload.romeo', import.meta.url))
const original = readFileSync(entry, 'utf8')
const source = original.replace('fn main() needs { Stdio } { print(workload(10000)) }', 'fn main() -> i32 { 0 }')
const result = compileProject(entry, { sourceOverride: source })
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const dir = mkdtempSync(join(tmpdir(), 'romeo-collections-bench-'))
function run(command, args) {
  const p = spawnSync(command, args, { encoding: 'utf8' })
  if (p.error || p.status !== 0) throw new Error(p.error?.message ?? p.stderr ?? command + ' failed')
  return p.stdout
}
const median = values => [...values].sort((a,b) => a-b)[Math.floor(values.length / 2)]
try {
  let c = emitProjectC(entry, { sourceOverride: source })
  const main = 'int main(void) { return rf_main(); }'
  if (!c.includes(main)) throw new Error('Native entry point not found')
  c = c.replace(main, `#include <time.h>
int main(int argc, char **argv) {
  if (argc != 2) return 1;
  int32_t n = (int32_t)atoi(argv[1]);
  struct timespec a, b;
  timespec_get(&a, TIME_UTC);
  int32_t result = rf_workload(n);
  timespec_get(&b, TIME_UTC);
  double ms = (double)(b.tv_sec - a.tv_sec) * 1000.0 + (b.tv_nsec - a.tv_nsec) / 1000000.0;
  printf("%.6f %d\\n", ms, result);
  return 0;
}`)
  const file = join(dir, 'bench.c'), exe = join(dir, process.platform === 'win32' ? 'bench.exe' : 'bench')
  writeFileSync(file, c)
  const cc = process.env.CC || 'cc'
  run(cc, ['-std=c11', '-O3', file, '-lm', '-o', exe])
  const results = []
  for (const n of sizes) {
    const expected = (n * (n - 1)) | 0
    const nativeMs = [], wasmMs = []
    for (let s = 0; s < samples; s++) {
      const [ms, checksum] = run(exe, [String(n)]).trim().split(' ').map(Number)
      if (checksum !== expected) throw new Error('Native checksum mismatch')
      nativeMs.push(ms)
      const instance = await instantiate(result.wasm)
      const start = performance.now()
      const value = instance.workload(n)
      wasmMs.push(performance.now() - start)
      if (value !== expected) throw new Error('Wasm checksum mismatch')
    }
    results.push({ count: n, checksum: expected, nativeMs, wasmMs,
      nativeMedianMs: median(nativeMs), wasmMedianMs: median(wasmMs) })
  }
  console.log(JSON.stringify({ scope: 'collection indexing workload', platform: platform(), arch: arch(),
    cpu: cpus()[0]?.model, node: process.version, compiler: run(cc, ['--version']).split('\n')[0],
    samples, wasmBytes: result.wasm.length, results,
    note: 'Includes data construction and lookup. Excludes compilation and instantiation. Fresh native process and Wasm instance per sample. No warmup. Not a production application benchmark.' }, null, 2))
} finally { rmSync(dir, { recursive: true, force: true }) }
