// Project scaffolding, test execution and JavaScript web bundles.
import { mkdirSync, readdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseStage } from './pipeline.js'
import { instantiate } from './runner.js'
import { installAgentFiles } from './agent-files.js'

const root = fileURLToPath(new URL('../', import.meta.url))
function emptyDirectory(path) {
  const dir = resolve(path)
  if (existsSync(dir) && readdirSync(dir).length) throw new Error('Directory must be empty: ' + dir)
  mkdirSync(dir, { recursive: true })
  return dir
}
export function initProject(path) {
  const dir = emptyDirectory(path)
  installAgentFiles(dir)
  writeFileSync(join(dir, 'romeo.json'), JSON.stringify({ name: basename(dir), dependencies: {} }, null, 2) + '\n')
  writeFileSync(join(dir, 'main.romeo'), `def add(a: i32, b: i32) -> i32:
    a + b

def test_add() -> bool:
    add(2, 3) == 5

def main() needs Stdio:
    print(add(2, 3))
`)
  return dir
}
export function initAiProject(path) {
  const dir = emptyDirectory(path)
  installAgentFiles(dir)
  writeFileSync(join(dir, 'romeo.json'), JSON.stringify({ name: basename(dir), dependencies: {} }, null, 2) + '\n')
  const source = readFileSync(join(root, 'examples/ai_dense.romeo'), 'utf8')
  writeFileSync(join(dir, 'main.romeo'), source + `
def test_square_gradient() -> bool:
    let tape = ai_tape_new()
    let x = ai_var(tape, 3.0)
    let y = ai_mul(tape, x, x)
    let ok = ai_backward(tape, y)
    ok && tape.grad[x] == 6.0
`)
  writeFileSync(join(dir, 'README.md'), '# Romeo AI project\n\nRun \`romeo run main.romeo\` to train the example. Run \`romeo test main.romeo\` for its gradient test.\n')
  return dir
}
export async function runTests(source, wasm, { host } = {}) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// package' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw new Error('Cannot discover tests')
  const tests = parsed.ast.fns.filter(fn => fn.name.startsWith('test_'))
  const results = []
  for (const fn of tests) {
    if (fn.params.length || fn.typeParams.length || ![null, 'bool'].includes(fn.ret)) {
      results.push({ name: fn.name, ok: false, error: 'Tests require no parameters and return bool or void' })
      continue
    }
    const output = []
    try {
      const exports = await instantiate(wasm, { host, print: value => output.push(String(value)) })
      const value = exports[fn.name]()
      results.push({ name: fn.name, ok: fn.ret !== 'bool' || Boolean(value), output })
    } catch (error) {
      results.push({ name: fn.name, ok: false, error: error.message, output })
    }
  }
  return results
}
export function buildWeb(wasm, output) {
  const dir = emptyDirectory(output)
  writeFileSync(join(dir, 'module.wasm'), wasm)
  writeFileSync(join(dir, 'runtime.mjs'), readFileSync(join(root, 'src/runner.js')))
  writeFileSync(join(dir, 'module.mjs'), `import { instantiate } from './runtime.mjs'

export async function loadRomeo({ print = console.log, bytes, host = {} } = {}) {
  if (!bytes) {
    const url = new URL('./module.wasm', import.meta.url)
    if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
      const { readFile } = await import('node:fs/promises')
      bytes = await readFile(url)
    } else {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Unable to load Romeo module: ' + response.status)
      bytes = await response.arrayBuffer()
    }
  }
  return instantiate(bytes, { print, host })
}

export function readRomeoString(memory, pointer) {
  const offset = pointer >>> 0
  const length = new DataView(memory.buffer).getUint32(offset, true)
  return new TextDecoder().decode(new Uint8Array(memory.buffer, offset + 4, length))
}
`)
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Romeo module</title></head>
<body><h1>Romeo module</h1><pre id="output"></pre>
<script type="module">
import { loadRomeo } from './module.mjs'
const output = document.getElementById('output')
try {
  const exports = await loadRomeo({ print: value => { output.textContent += value + '\\n' } })
  output.textContent += 'Exports: ' + Object.keys(exports).join(', ')
} catch (error) { output.textContent = error.message }
</script></body></html>
`)
  writeFileSync(join(dir, 'README.md'), '# Romeo JavaScript module\n\nImport `loadRomeo` from `module.mjs` in Node or a browser. ' +
    'Serve this directory over HTTP for browser use. The returned object contains raw WebAssembly exports. ' +
    'String and array values use pointers into exported memory.\n')
  return dir
}
