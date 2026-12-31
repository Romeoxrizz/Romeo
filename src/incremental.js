// Optional content-based cache for successful project checks.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, hasUses, compileProject } from './project.js'
import { checkSource } from './pipeline.js'

const compilerDir = dirname(fileURLToPath(import.meta.url))
let compilerFingerprint
function fingerprint() {
  if (!compilerFingerprint) {
    const hash = createHash('sha256')
    for (const name of readdirSync(compilerDir).filter(n => n.endsWith('.js')).sort()) {
      hash.update(name); hash.update(readFileSync(join(compilerDir, name)))
    }
    compilerFingerprint = hash.digest('hex')
  }
  return compilerFingerprint
}

export function checkIncremental(file, source) {
  const project = loadProject(file, { sourceOverride: source })
  const hash = createHash('sha256').update(fingerprint())
  for (const unit of project.units) {
    hash.update(JSON.stringify([unit.file, unit.source]))
  }
  const key = hash.digest('hex')
  const id = createHash('sha256').update(resolve(file)).digest('hex').slice(0, 24)
  const dir = join(project.root, '.romeo', 'cache', 'check')
  const cache = join(dir, id + '.json')
  try {
    if (JSON.parse(readFileSync(cache, 'utf8')).key === key)
      return { ok: true, errors: [], cached: true }
  } catch { /* Missing or incomplete cache entries are recomputed. */ }
  const result = hasUses(source)
    ? compileProject(file, { checkOnly: true, sourceOverride: source })
    : checkSource(source)
  if (result.ok) {
    try {
      mkdirSync(dir, { recursive: true })
      const temporary = cache + '.' + process.pid + '.tmp'
      writeFileSync(temporary, JSON.stringify({ key }))
      renameSync(temporary, cache)
    } catch { /* Checking still works on read-only projects. */ }
  }
  return { ...result, cached: false }
}
