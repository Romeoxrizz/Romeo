// Summarize one paired report. Separate runtime captures are intentionally not compared.
import { readFileSync } from 'node:fs'
const [file] = process.argv.slice(2)
if (!file) throw new Error('Usage: node tools/compare-bench.mjs paired-report.json')
const report = JSON.parse(readFileSync(file, 'utf8'))
if (report.schema !== 'romeo-fair-benchmark-1' || !report.machine || !report.sourceSha256 || !report.results)
  throw new Error('Expected one report from tools/bench-fair.mjs; separate captures are not a paired comparison')
console.log(`One paired run on ${report.machine.cpu} (${report.machine.platform}-${report.machine.arch})`)
console.log(`Romeo ${report.runtimes.romeo}, Node ${report.runtimes.node}, ${report.runtimes.python}`)
for (const result of report.results) {
  const values = result.mediansMs
  console.log(`${result.name} (${result.iterations}): Romeo/Wasm ${values.romeo_wasm.toFixed(3)} ms; ` +
    `Node ${values.javascript_node.toFixed(3)} ms; Python ${values.python.toFixed(3)} ms`)
}
console.log('Descriptive medians only; this single run does not establish a general speed ranking.')
