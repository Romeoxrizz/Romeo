import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { emitC } from '../src/native-c.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'romeo-bootstrap-'))
const cc = process.env.CC || 'cc'
function run(command, args, input) {
  const p = spawnSync(command, args, { input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  if (p.error || p.status !== 0) throw new Error(p.error?.message || p.stderr || 'Command failed: ' + command)
  return p.stdout
}
function compile(source, target, header) {
  const args = ['-std=c11', '-O2', ...(header ? ['-include', header] : []), source, '-lm', '-o', target]
  run(cc, args)
}
const hash = s => createHash('sha256').update(s).digest('hex')
try {
  const source = readFileSync(join(root, 'bootstrap/compiler.romeo'), 'utf8')
  const native = emitC(source)
  const skeleton = emitC('fn main() -> i32 { 0 }')
  const boundary = skeleton.indexOf('int32_t rf_main(void);')
  if (boundary < 0) throw new Error('Runtime boundary not found')
  const header = join(dir, 'runtime.h')
  writeFileSync(header, skeleton.slice(0, boundary))
  const stage1c = join(dir, 'stage1.c'), stage1 = join(dir, 'stage1')
  writeFileSync(stage1c, native)
  compile(stage1c, stage1)
  const stage2c = run(stage1, [], source)
  const stage2file = join(dir, 'stage2.c'), stage2 = join(dir, 'stage2')
  writeFileSync(stage2file, stage2c)
  compile(stage2file, stage2, header)
  const stage3c = run(stage2, [], source)
  if (stage2c !== stage3c) throw new Error('Bootstrap output differs')
  const hello = readFileSync(join(root, 'bootstrap/hello.romeo'), 'utf8')
  const helloC = join(dir, 'hello.c'), helloExe = join(dir, 'hello')
  writeFileSync(helloC, run(stage2, [], hello))
  compile(helloC, helloExe, header)
  if (run(helloExe, []).trim() !== '49') throw new Error('Compiled example returned unexpected output')
  const reference = join(dir, 'reference.c'), referenceExe = join(dir, 'reference')
  writeFileSync(reference, emitC(hello))
  compile(reference, referenceExe)
  if (run(referenceExe, []) !== run(helloExe, [])) throw new Error('Example differs from reference backend')
  const lexer = readFileSync(join(root, 'bootstrap/lexer.romeo'), 'utf8')
  const lexerC = join(dir, 'lexer.c'), lexerExe = join(dir, 'lexer')
  writeFileSync(lexerC, run(stage2, [], lexer))
  compile(lexerC, lexerExe, header)
  const lexerRefC = join(dir, 'lexer-reference.c'), lexerRef = join(dir, 'lexer-reference')
  writeFileSync(lexerRefC, emitC(lexer))
  compile(lexerRefC, lexerRef)
  const lexerInput = 'fn sample(x: i32) -> i32 { // comment\n  x + 12\n}\n'
  if (run(lexerExe, [], lexerInput) !== run(lexerRef, [], lexerInput))
    throw new Error('Bootstrapped lexer differs from reference backend')
  console.log(JSON.stringify({ status: 'passed', scope: 'restricted Romeo subset',
    stage2Sha256: hash(stage2c), stage3Sha256: hash(stage3c), exampleOutput: '49',
    bootstrappedLexer: 'matches reference on sample input',
    compiler: run(cc, ['--version']).split('\n')[0] }, null, 2))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
