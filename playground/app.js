// Romeo playground: compiles and runs Romeo in the browser using the same
// compiler and runner modules as the CLI (../src/*.js).
import { compile, VERSION } from '../src/index.js'
import { run } from '../src/runner.js'

const SAMPLES = [
  ['hello', 'hello — smallest program'],
  ['fib', 'fib — recursion'],
  ['fizzbuzz', 'fizzbuzz — strings + if'],
  ['primes', 'primes — loops + bools'],
  ['collatz', 'collatz — nested loops'],
  ['floats', 'floats — f64 math'],
  ['strings', 'strings — concat, len, to_str'],
  ['gcd', 'gcd — Euclid + logic'],
  ['arrays', 'arrays — fixed-size, bounds-checked'],
  ['squares', 'squares — for loops + consts'],
  ['shapes', 'shapes — structs, enums, match'],
  ['text', 'text — for-in, byte strings, slice'],
  ['generics', 'generics — generic functions'],
  ['option_result', 'option_result — generic Option, Result, List'],
]

const STORAGE_KEY = 'romeo-playground:source'

const $ = (id) => document.getElementById(id)
const code = $('code')
const sample = $('sample')
const runBtn = $('run')
const statusEl = $('status')
const errorsEl = $('errors')
const outputEl = $('output')

$('version').textContent = 'v' + VERSION

function setStatus(text, kind = '') {
  statusEl.textContent = text
  statusEl.className = 'status' + (kind ? ' ' + kind : '')
}

function showErrors(lines) {
  errorsEl.textContent = lines.join('\n')
  errorsEl.hidden = lines.length === 0
}

function clearResult() {
  outputEl.textContent = ''
  showErrors([])
  setStatus('')
}

function saveSource() {
  try { localStorage.setItem(STORAGE_KEY, code.value) } catch { /* private mode */ }
}

async function loadSample(name, { quiet = false } = {}) {
  try {
    const res = await fetch(`../examples/${name}.romeo`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    code.value = await res.text()
    code.scrollTop = 0
    code.scrollLeft = 0
    saveSource()
    clearResult()
    if (!quiet) setStatus(`Loaded sample '${name}'. Press Run (Ctrl+Enter).`)
  } catch (e) {
    setStatus(`Could not load sample '${name}': ${e.message}`, 'bad')
  }
}

// Populate the sample picker.
const custom = new Option('my program (edited)', '')
sample.append(custom)
for (const [name, label] of SAMPLES) sample.append(new Option(label, name))
sample.value = 'hello'

sample.addEventListener('change', () => {
  if (sample.value) loadSample(sample.value)
})

code.addEventListener('input', () => {
  saveSource()
  sample.value = ''
})

code.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault()
    const start = code.selectionStart
    const end = code.selectionEnd
    code.setRangeText('  ', start, end, 'end')
    saveSource()
  }
})

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    runProgram()
  }
})

runBtn.addEventListener('click', () => runProgram())

async function runProgram() {
  runBtn.disabled = true
  outputEl.textContent = ''
  showErrors([])
  setStatus('Compiling…')
  try {
    const t0 = performance.now()
    const result = compile(code.value)
    const compileMs = performance.now() - t0

    if (!result.ok) {
      const lines = result.errors.map((e) =>
        typeof e.line === 'number' && e.line > 0
          ? `line ${e.line}, col ${e.col}: ${e.message}`
          : e.message,
      )
      showErrors(lines)
      const n = result.errors.length
      setStatus(`${n} compile error${n === 1 ? '' : 's'} — nothing was run`, 'bad')
      return
    }

    const lines = []
    try {
      await run(result.wasm, { print: (v) => lines.push(String(v)) })
    } catch (e) {
      // Keep whatever the program printed before it stopped.
      outputEl.textContent = lines.join('\n')
      showErrors([e instanceof WebAssembly.RuntimeError ? `runtime trap: ${e.message}` : (e && e.message) || String(e)])
      setStatus('Compiled, but stopped at runtime', 'bad')
      return
    }

    outputEl.textContent = lines.join('\n')
    setStatus(`ok · ${result.wasm.byteLength} bytes of wasm · compiled in ${compileMs.toFixed(1)} ms`, 'ok')
  } finally {
    runBtn.disabled = false
  }
}

// Boot: restore the last program if there is one, otherwise load the hello sample.
let restored = ''
try { restored = localStorage.getItem(STORAGE_KEY) || '' } catch { /* ignore */ }
if (restored.trim()) {
  code.value = restored
  sample.value = ''
  setStatus('Restored your last program. Press Run (Ctrl+Enter).')
} else {
  loadSample('hello')
}
