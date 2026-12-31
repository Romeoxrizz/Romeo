import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import { compileProject } from '../src/project.js'
import { emitProjectC } from '../src/native-c.js'
import { instantiate } from '../src/runner.js'

const source = fileURLToPath(new URL('../examples/ai_dense.romeo', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'romeo-ai-bench-'))
try {
  const result = compileProject(source)
  if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
  const c = join(dir, 'program.c'), exe = join(dir, process.platform === 'win32' ? 'program.exe' : 'program')
  writeFileSync(c, emitProjectC(source))
  execFileSync(process.env.CC || 'cc', ['-std=c11', '-O3', c, '-o', exe, '-lm'])
  const wasmTimes = [], nativeTimes = []
  let wasmLoss, nativeLoss
  for (let i = 0; i < 6; i++) {
    const output = []
    const instance = await instantiate(result.wasm, { print: v => output.push(v) })
    let start = performance.now()
    instance.main()
    const wasmMs = performance.now() - start
    wasmLoss = Number(output[1])
    start = performance.now()
    const nativeOutput = execFileSync(exe, { encoding: 'utf8' }).trim().split(/\r?\n/)
    const nativeMs = performance.now() - start
    nativeLoss = Number(nativeOutput[1])
    if (!Number.isFinite(wasmLoss) || !Number.isFinite(nativeLoss) || Math.abs(wasmLoss - nativeLoss) > 1e-8)
      throw new Error('Training results differ')
    if (i > 0) { wasmTimes.push(wasmMs); nativeTimes.push(nativeMs) }
  }
  const median = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]
  console.log(JSON.stringify({ platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    node: process.version, wasmMs: median(wasmTimes), nativeProcessMs: median(nativeTimes),
    wasmLoss, nativeLoss, note: 'Wasm measures main only; native includes process startup. Compilation excluded.' }, null, 2))
} finally { rmSync(dir, { recursive: true, force: true }) }
