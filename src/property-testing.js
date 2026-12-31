// Deterministic property tests for scalar Romeo functions.
import { parseStage } from './pipeline.js'
import { instantiate } from './runner.js'

const supported = new Set(['i32', 'f64', 'bool'])
function generator(seed) {
  let state = (seed >>> 0) || 0x9e3779b9
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5
    return state >>> 0
  }
}
function sample(type, index, random) {
  if (type === 'bool') return index < 2 ? Boolean(index) : Boolean(random() & 1)
  const edges = type === 'i32' ? [0, 1, -1, -2147483648, 2147483647] : [0, 1, -1, 0.5, -0.5]
  if (index < edges.length) return edges[index]
  return type === 'i32' ? random() | 0 : ((random() | 0) % 100000) / 100
}
function valid(type, value) {
  return type === 'bool' ? typeof value === 'boolean' : type === 'i32'
    ? Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
    : typeof value === 'number' && Number.isFinite(value)
}
function smaller(type, value) {
  if (type === 'bool') return value ? [false] : []
  if (value === 0) return []
  const half = type === 'i32' ? Math.trunc(value / 2) : value / 2
  return [...new Set([0, Math.sign(value), half])].filter(x => Math.abs(x) < Math.abs(value))
}

export async function runProperties(source, wasm, { host, seed = 1, cases = 100, replay } = {}) {
  if (!Number.isInteger(seed) || !Number.isInteger(cases) || cases < 1 || cases > 1000000)
    throw new Error('Expected an integer seed and 1 to 1000000 cases')
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// import' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) throw new Error('Cannot discover properties')
  const functions = parsed.ast.fns.filter(fn => fn.name.startsWith('prop_'))
  if (replay && !functions.some(fn => fn.name === replay.name)) throw new Error('Unknown replay property')
  const results = []
  for (const fn of functions) {
    if (replay && fn.name !== replay.name) continue
    const types = fn.params.map(p => p.type)
    if (fn.ret !== 'bool' || !types.length || types.some(t => !supported.has(t)) ||
        fn.typeParams.length || fn.needs.length) {
      results.push({ name: fn.name, ok: false, error: 'Properties require pure scalar parameters and bool return' })
      continue
    }
    const exports = await instantiate(wasm, { host })
    function outcome(args) {
      try { return exports[fn.name](...args) ? null : 'false' }
      catch (error) { return 'trap: ' + error.message }
    }
    const random = generator(seed)
    const count = replay ? 1 : cases
    let failure = null
    for (let i = 0; i < count; i++) {
      const args = replay ? replay.args : types.map(t => sample(t, i, random))
      if (!Array.isArray(args) || args.length !== types.length || args.some((x, j) => !valid(types[j], x)))
        throw new Error('Invalid replay arguments for ' + fn.name)
      const error = outcome(args)
      if (error === null) continue
      let minimal = [...args], attempts = 0, changed = true
      const same = result => result !== null && (error === 'false' ? result === 'false' : result.startsWith('trap:'))
      while (changed && attempts < 100) {
        changed = false
        for (let j = 0; j < types.length && attempts < 100; j++) {
          for (const value of smaller(types[j], minimal[j])) {
            const candidate = [...minimal]; candidate[j] = value; attempts++
            if (same(outcome(candidate))) { minimal = candidate; changed = true; break }
          }
        }
      }
      failure = { name: fn.name, ok: false, cases: i + 1, seed, error,
        replay: { name: fn.name, args: minimal }, shrinkAttempts: attempts }
      break
    }
    results.push(failure ?? { name: fn.name, ok: true, cases: count, seed })
  }
  return results
}
