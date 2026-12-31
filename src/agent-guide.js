import { readFileSync } from 'node:fs'
import { VERSION } from './version.js'

const guides = Object.freeze({
  ai: ['ROMEO_AI_CODING_AGENTS.md', 'Agent setup, project context, and the short feedback loop.'],
  syntax: ['ROMEO_SPEC.md', 'Romeo syntax and language rules.'],
  effects: ['ROMEO_SPEC.md', 'Effect annotations and effect-checking rules.'],
  memory: ['ROMEO_MEMORY_MODEL.md', 'Wasm memory layout, allocation, bounds, and runtime behavior.'],
  ownership: ['ROMEO_OWNERSHIP_DESIGN.md', 'Proposed ownership rules and implementation plan; design document, not a claim of compiler enforcement.'],
  testing: ['ROMEO_2_7_AI_DEV.md', 'Tests, generated properties, and incremental checks.'],
  packages: ['ROMEO_1.1_GUIDE.md', 'Package and module workflow.'],
  compiler: ['ROMEO_COMPILER_STAGES.md', 'Compiler stages, contracts, and current pipeline.'],
  benchmarks: ['ROMEO_BENCHMARKS.md', 'Benchmark method, measurements, and comparison limits.'],
})

export function agentGuide(topic) {
  if (topic === undefined) {
    return {
      ok: true,
      version: VERSION,
      topics: Object.entries(guides).map(([name, [path, description]]) => ({ name, path: `docs/${path}`, description })),
      usage: 'romeo agent guide TOPIC',
    }
  }
  const entry = guides[topic]
  if (!entry) throw new Error(`Unknown guide topic '${topic}'. Available topics: ${Object.keys(guides).join(', ')}`)
  const [file, description] = entry
  return {
    ok: true,
    version: VERSION,
    topic,
    path: `docs/${file}`,
    description,
    content: readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8'),
  }
}
