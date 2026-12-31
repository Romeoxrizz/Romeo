#!/usr/bin/env node
// Romeo knowledge base tool: validate, search, list and show records.
// Uses Node built-ins only. The runtime compiler (src/) never imports this file.
//
//   node tools/kb.mjs validate [--json]
//   node tools/kb.mjs search <query words...> [--json]
//   node tools/kb.mjs list [decisions|sources] [--json]
//   node tools/kb.mjs show <id> [--json]

import { readFileSync, existsSync } from 'node:fs'
import { join, dirname, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

export const KB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'knowledge')
export const ROOT = resolve(KB_DIR, '..')

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const isISODate = (v) => typeof v === 'string' && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v))
const KB_VERSION = /^kb-\d{4}-\d{2}-\d{2}\.\d+$/
const DECISION_ID = /^K-\d{3}$/
const SOURCE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SEMVER = /^\d+\.\d+\.\d+$/

function isHttpsUrl(v) {
  if (typeof v !== 'string' || /\s/.test(v)) return false
  try {
    return new URL(v).protocol === 'https:'
  } catch {
    return false
  }
}

// Load the knowledge base from a directory (defaults to romeo/knowledge).
export function loadKb(dir = KB_DIR) {
  const sources = JSON.parse(readFileSync(join(dir, 'sources.json'), 'utf8'))
  const decisions = JSON.parse(readFileSync(join(dir, 'decisions.json'), 'utf8'))
  const changelog = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')
  const readme = existsSync(join(dir, 'README.md')) ? readFileSync(join(dir, 'README.md'), 'utf8') : ''
  return { sources, decisions, changelog, readme, dir }
}

// Validate the schema, cross-references and evidence paths. Returns a list of error strings.
export function validateKb(kb, { root = ROOT } = {}) {
  const errors = []
  const bad = (where, message) => errors.push(`${where}: ${message}`)
  const src = kb.sources
  const dec = kb.decisions

  if (!src || typeof src !== 'object') return ['sources.json: not an object']
  if (!dec || typeof dec !== 'object') return ['decisions.json: not an object']

  if (src.schema !== 'romeo-kb-sources@1') bad('sources.json', `schema must be 'romeo-kb-sources@1', found ${JSON.stringify(src.schema)}`)
  if (dec.schema !== 'romeo-kb-decisions@1') bad('decisions.json', `schema must be 'romeo-kb-decisions@1', found ${JSON.stringify(dec.schema)}`)
  if (!isNonEmptyString(src.kbVersion) || !KB_VERSION.test(src.kbVersion)) bad('sources.json', 'kbVersion must look like kb-YYYY-MM-DD.N')
  if (src.kbVersion !== dec.kbVersion) bad('decisions.json', `kbVersion ${JSON.stringify(dec.kbVersion)} does not match sources.json ${JSON.stringify(src.kbVersion)}`)
  if (!isISODate(src.retrieved)) bad('sources.json', 'retrieved must be an ISO date (YYYY-MM-DD)')
  if (!isISODate(dec.date)) bad('decisions.json', 'date must be an ISO date (YYYY-MM-DD)')
  if (!isNonEmptyString(src.licenseNote)) bad('sources.json', 'licenseNote must be a non-empty string')

  const topics = Array.isArray(src.topics) ? src.topics : []
  if (topics.length === 0) bad('sources.json', 'topics must be a non-empty array')
  if (new Set(topics).size !== topics.length) bad('sources.json', 'topics contains duplicates')
  for (const t of topics) if (!isNonEmptyString(t)) bad('sources.json', 'topics entries must be non-empty strings')

  const statuses = Array.isArray(dec.statuses) ? dec.statuses : []
  const areas = Array.isArray(dec.areas) ? dec.areas : []
  if (statuses.length === 0) bad('decisions.json', 'statuses must be a non-empty array')
  if (areas.length === 0) bad('decisions.json', 'areas must be a non-empty array')

  // ── sources ────────────────────────────────────────────────────────────────
  const sourceIds = new Set()
  const coveredTopics = new Set()
  const list = Array.isArray(src.sources) ? src.sources : []
  if (list.length === 0) bad('sources.json', 'sources must be a non-empty array')
  list.forEach((s, i) => {
    const at = `sources[${s && s.id ? s.id : i}]`
    if (!s || typeof s !== 'object') { bad(at, 'not an object'); return }
    if (typeof s.id !== 'string' || !SOURCE_ID.test(s.id)) bad(at, 'id must be kebab-case')
    else if (sourceIds.has(s.id)) bad(at, `duplicate source id '${s.id}'`)
    else sourceIds.add(s.id)
    for (const key of ['name', 'kind', 'license', 'licenseEvidence', 'summary']) {
      if (!isNonEmptyString(s[key])) bad(at, `${key} must be a non-empty string`)
    }
    if (!isHttpsUrl(s.url)) bad(at, 'url must be an https URL')
    if (s.repo !== null && !isHttpsUrl(s.repo)) bad(at, 'repo must be null or an https URL')
    if (s.branch !== null && !isNonEmptyString(s.branch)) bad(at, 'branch must be null or a non-empty string')
    const v = s.verified
    if (!v || typeof v !== 'object') bad(at, 'verified must be an object')
    else {
      if (!isISODate(v.date)) bad(at, 'verified.date must be an ISO date')
      if (typeof v.urlStatus !== 'number') bad(at, 'verified.urlStatus must be a number')
      if (typeof v.repoApi !== 'boolean') bad(at, 'verified.repoApi must be a boolean')
      if (!isNonEmptyString(v.note)) bad(at, 'verified.note must be a non-empty string')
    }
    if (!Array.isArray(s.focus) || s.focus.length === 0) bad(at, 'focus must be a non-empty array')
    else for (const t of s.focus) if (!topics.includes(t)) bad(at, `focus topic '${t}' is not in topics`)
    if (!Array.isArray(s.findings) || s.findings.length === 0) bad(at, 'findings must be a non-empty array')
    else s.findings.forEach((f, j) => {
      if (!f || !topics.includes(f.topic)) bad(at, `findings[${j}].topic must be one of the declared topics`)
      else coveredTopics.add(f.topic)
      if (!f || !isNonEmptyString(f.insight)) bad(at, `findings[${j}].insight must be a non-empty string`)
    })
    for (const key of ['romeoTakeaways', 'caveats']) {
      if (!Array.isArray(s[key])) bad(at, `${key} must be an array`)
      else for (const t of s[key]) if (!isNonEmptyString(t)) bad(at, `${key} entries must be non-empty strings`)
    }
    if (Array.isArray(s.caveats) && s.caveats.length === 0 && s.kind === 'language') bad(at, 'a language source should record its caveats')
  })
  for (const t of topics) if (!coveredTopics.has(t)) bad('sources.json', `topic '${t}' is not covered by any finding`)

  // ── decisions ──────────────────────────────────────────────────────────────
  const decisionIds = new Set()
  const dlist = Array.isArray(dec.decisions) ? dec.decisions : []
  if (dlist.length === 0) bad('decisions.json', 'decisions must be a non-empty array')
  const requiredStrings = ['title', 'area', 'origin', 'purpose', 'licenseConsideration', 'romeoDesign', 'performance', 'safety', 'cost', 'compatibility']
  const requiredArrays = ['benefits', 'limitations', 'evidence']
  dlist.forEach((d, i) => {
    const at = `decisions[${d && d.id ? d.id : i}]`
    if (!d || typeof d !== 'object') { bad(at, 'not an object'); return }
    if (typeof d.id !== 'string' || !DECISION_ID.test(d.id)) bad(at, 'id must look like K-001')
    else if (decisionIds.has(d.id)) bad(at, `duplicate decision id '${d.id}'`)
    else decisionIds.add(d.id)
    for (const key of requiredStrings) if (!isNonEmptyString(d[key])) bad(at, `${key} must be a non-empty string`)
    if (!statuses.includes(d.status)) bad(at, `status ${JSON.stringify(d.status)} is not one of ${statuses.join(', ')}`)
    if (!areas.includes(d.area)) bad(at, `area ${JSON.stringify(d.area)} is not declared in areas`)
    if (!Array.isArray(d.sources)) bad(at, 'sources must be an array')
    else for (const s of d.sources) if (!sourceIds.has(s)) bad(at, `cites unknown source '${s}'`)
    for (const key of requiredArrays) {
      if (!Array.isArray(d[key])) bad(at, `${key} must be an array`)
      else for (const t of d[key]) if (!isNonEmptyString(t)) bad(at, `${key} entries must be non-empty strings`)
    }
    if (!isISODate(d.date)) bad(at, 'date must be an ISO date')
    if (d.status === 'implemented') {
      if (!isNonEmptyString(d.implementedIn) || !SEMVER.test(d.implementedIn)) bad(at, 'implemented decisions need implementedIn (x.y.z)')
      if (!Array.isArray(d.evidence) || d.evidence.length === 0) bad(at, 'implemented decisions need at least one evidence path')
    } else {
      if (d.implementedIn !== undefined) bad(at, 'implementedIn is only allowed on implemented decisions')
      if (Array.isArray(d.evidence) && d.evidence.length > 0) bad(at, 'evidence is only allowed on implemented decisions')
    }
    if (Array.isArray(d.evidence)) {
      for (const p of d.evidence) {
        if (!isNonEmptyString(p)) { bad(at, 'evidence paths must be non-empty strings'); continue }
        if (isAbsolute(p) || p.split('/').includes('..')) { bad(at, `evidence path '${p}' must be relative inside the repository`); continue }
        if (!existsSync(join(root, p))) bad(at, `evidence path '${p}' does not exist`)
      }
    }
  })
  for (const id of ['K-001', 'K-002', 'K-003']) {
    const d = dlist.find((x) => x && x.id === id)
    if (!d) bad('decisions.json', `required 0.4 decision ${id} is missing`)
    else if (d.status !== 'implemented') bad(`decisions[${id}]`, 'must be implemented in 0.4.0')
  }

  // ── changelog / README ─────────────────────────────────────────────────────
  if (!isNonEmptyString(kb.changelog)) bad('knowledge/CHANGELOG.md', 'must not be empty')
  else if (isNonEmptyString(src.kbVersion) && !kb.changelog.includes(src.kbVersion)) bad('knowledge/CHANGELOG.md', `does not mention the current version '${src.kbVersion}'`)
  if (kb.readme !== undefined && !isNonEmptyString(kb.readme)) bad('knowledge/README.md', 'must exist and not be empty')

  return errors
}

// ── search ───────────────────────────────────────────────────────────────────
function searchableFields(record, type) {
  if (type === 'source') {
    return [
      ['id', 6, record.id],
      ['name', 4, record.name],
      ['summary', 2, record.summary],
      ['focus', 1, (record.focus || []).join(' ')],
      ['findings', 1.5, (record.findings || []).map((f) => `${f.topic} ${f.insight}`).join(' ')],
      ['takeaways', 1, (record.romeoTakeaways || []).join(' ')],
      ['caveats', 0.5, (record.caveats || []).join(' ')],
      ['license', 0.5, record.license || ''],
    ]
  }
  return [
    ['id', 6, record.id],
    ['title', 4, record.title],
    ['area', 2, record.area || ''],
    ['status', 1, record.status || ''],
    ['sources', 0.5, (record.sources || []).join(' ')],
    ['purpose', 2, record.purpose || ''],
    ['romeoDesign', 1.5, record.romeoDesign || ''],
    ['origin', 1, record.origin || ''],
    ['benefits', 1, (record.benefits || []).join(' ')],
    ['limitations', 1, (record.limitations || []).join(' ')],
    ['safety', 1, record.safety || ''],
    ['performance', 1, record.performance || ''],
    ['cost', 1, record.cost || ''],
    ['compatibility', 0.75, record.compatibility || ''],
    ['licenseConsideration', 0.5, record.licenseConsideration || ''],
  ]
}

function countOccurrences(hay, needle) {
  let count = 0
  let pos = hay.indexOf(needle)
  while (pos !== -1 && count < 5) {
    count += 1
    pos = hay.indexOf(needle, pos + needle.length)
  }
  return count
}

function truncate(text, max = 110) {
  const clean = String(text).replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : clean.slice(0, max - 1).trimEnd() + '…'
}

function scoreRecord(record, type, tokens) {
  const fields = searchableFields(record, type).map(([name, weight, text]) => ({ name, weight, text: String(text || ''), lower: String(text || '').toLowerCase() }))
  let score = 0
  let matchedTokens = 0
  let allTokensField = null
  const matchedFields = new Set()
  for (const tok of tokens) {
    let matchedAny = false
    for (const f of fields) {
      const n = countOccurrences(f.lower, tok)
      if (n === 0) continue
      matchedAny = true
      matchedFields.add(f)
      score += f.weight * n
    }
    if (matchedAny) matchedTokens += 1
  }
  if (matchedTokens === 0) return null
  if (matchedTokens === tokens.length) {
    score *= 2
    // Prefer a single field that contains every token, for the snippet.
    const candidates = fields.filter((f) => tokens.every((t) => f.lower.includes(t)))
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.weight - a.weight)
      allTokensField = candidates[0]
    }
  }
  const snippetField = allTokensField || [...matchedFields].sort((a, b) => b.weight - a.weight)[0]
  return { score, match: snippetField.name, snippet: truncate(snippetField.text) }
}

// Ranked substring search over sources and decisions. Empty query -> [].
export function searchKb(kb, query) {
  const tokens = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  const results = []
  for (const s of kb.sources.sources) {
    const r = scoreRecord(s, 'source', tokens)
    if (r) results.push({ type: 'source', id: s.id, title: s.name, score: Math.round(r.score * 100) / 100, match: r.match, snippet: r.snippet })
  }
  for (const d of kb.decisions.decisions) {
    const r = scoreRecord(d, 'decision', tokens)
    if (r) results.push({ type: 'decision', id: d.id, title: d.title, status: d.status, implementedIn: d.implementedIn, score: Math.round(r.score * 100) / 100, match: r.match, snippet: r.snippet })
  }
  results.sort((a, b) => b.score - a.score || a.type.localeCompare(b.type) || a.id.localeCompare(b.id))
  return results
}

export function findRecord(kb, id) {
  const d = kb.decisions.decisions.find((x) => x.id === id)
  if (d) return { type: 'decision', record: d }
  const s = kb.sources.sources.find((x) => x.id === id)
  if (s) return { type: 'source', record: s }
  return null
}

function bullets(items, indent = '  ') {
  return (items || []).map((t) => `${indent}- ${t}`).join('\n')
}

export function formatRecord(type, record) {
  const lines = []
  if (type === 'decision') {
    lines.push(`${record.id}  ${record.title}`)
    lines.push(`status: ${record.status}${record.implementedIn ? ` (${record.implementedIn})` : ''}`)
    lines.push(`area: ${record.area}`)
    lines.push(`sources: ${record.sources.length ? record.sources.join(', ') : '(none)'}`)
    lines.push(`date: ${record.date}`)
    for (const key of ['origin', 'purpose', 'licenseConsideration', 'romeoDesign', 'performance', 'safety', 'cost', 'compatibility']) {
      lines.push('', `${key}: ${record[key]}`)
    }
    lines.push('', 'benefits:', bullets(record.benefits))
    lines.push('', 'limitations:', bullets(record.limitations))
    lines.push('', `evidence: ${record.evidence.length ? '' : '(none)'}`)
    if (record.evidence.length) lines.push(bullets(record.evidence))
    return lines.join('\n')
  }
  lines.push(`${record.id}  ${record.name}`)
  lines.push(`kind: ${record.kind}`)
  lines.push(`url: ${record.url}`)
  lines.push(`repo: ${record.repo ?? '(none)'}${record.branch ? ` (branch ${record.branch})` : ''}`)
  lines.push(`license: ${record.license}`)
  lines.push(`license evidence: ${record.licenseEvidence}`)
  lines.push(`verified: ${record.verified.date}, url status ${record.verified.urlStatus}, repo api ${record.verified.repoApi} — ${record.verified.note}`)
  lines.push(`focus: ${record.focus.join(', ')}`)
  lines.push('', `summary: ${record.summary}`)
  lines.push('', 'findings:')
  for (const f of record.findings) lines.push(`  - [${f.topic}] ${f.insight}`)
  lines.push('', 'romeo takeaways:', bullets(record.romeoTakeaways))
  lines.push('', 'caveats:', bullets(record.caveats))
  return lines.join('\n')
}

export function formatSearchResults(results) {
  return results.map((r) => {
    const tag = r.type === 'decision'
      ? `decision · ${r.status}${r.implementedIn ? ' ' + r.implementedIn : ''}`
      : 'source'
    return `${r.id}  [${tag}]  ${r.title}  (score ${r.score})\n    ${r.snippet}`
  }).join('\n')
}

const USAGE = `usage: node tools/kb.mjs <command> [arguments] [--json]

  validate                 check schemas, IDs, dates, licenses, references and evidence paths
  search <query words...>  ranked search over sources and decisions
  list [decisions|sources] list all record IDs and titles
  show <id>                print one source or decision (for example K-001 or rust)

The knowledge base lives in knowledge/ (sources.json, decisions.json, CHANGELOG.md).`

function main(argv) {
  const args = argv.filter((a) => a !== '--json')
  const asJson = argv.includes('--json')
  const command = args[0]
  if (!command || command === 'help' || command === '-h' || command === '--help') {
    process.stdout.write(USAGE + '\n')
    return 0
  }
  let kb
  try {
    kb = loadKb()
  } catch (e) {
    process.stderr.write(`kb: cannot load knowledge base: ${e.message}\n`)
    return 1
  }
  if (command === 'validate') {
    const errors = validateKb(kb)
    if (asJson) {
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, kbVersion: kb.sources.kbVersion, sources: kb.sources.sources.length, decisions: kb.decisions.decisions.length, errors }, null, 2) + '\n')
      return errors.length === 0 ? 0 : 1
    }
    if (errors.length > 0) {
      for (const e of errors) process.stderr.write(`kb: ${e}\n`)
      process.stderr.write(`kb: ${errors.length} problem${errors.length === 1 ? '' : 's'} found\n`)
      return 1
    }
    process.stdout.write(`ok: ${kb.sources.sources.length} sources, ${kb.decisions.decisions.length} decisions (${kb.sources.kbVersion})\n`)
    return 0
  }
  if (command === 'search') {
    const query = args.slice(1).join(' ')
    if (!query.trim()) {
      process.stderr.write('kb: search needs a query (for example: node tools/kb.mjs search string bytes)\n')
      return 1
    }
    const results = searchKb(kb, query)
    if (asJson) process.stdout.write(JSON.stringify(results, null, 2) + '\n')
    else if (results.length === 0) process.stdout.write(`no matches for '${query}'\n`)
    else process.stdout.write(formatSearchResults(results) + '\n')
    return 0
  }
  if (command === 'list') {
    const what = args[1] || 'all'
    if (!['all', 'decisions', 'sources'].includes(what)) {
      process.stderr.write(`kb: list accepts 'decisions', 'sources' or nothing, found '${what}'\n`)
      return 1
    }
    const rows = []
    if (what !== 'sources') for (const d of kb.decisions.decisions) rows.push({ type: 'decision', id: d.id, status: d.status, title: d.title })
    if (what !== 'decisions') for (const s of kb.sources.sources) rows.push({ type: 'source', id: s.id, title: s.name })
    if (asJson) process.stdout.write(JSON.stringify(rows, null, 2) + '\n')
    else for (const r of rows) process.stdout.write(`${r.id}  [${r.type}${r.status ? ' · ' + r.status : ''}]  ${r.title}\n`)
    return 0
  }
  if (command === 'show') {
    const id = args[1]
    if (!id) {
      process.stderr.write('kb: show needs an id (for example: node tools/kb.mjs show K-001)\n')
      return 1
    }
    const found = findRecord(kb, id)
    if (!found) {
      // Allow a case-tolerant lookup for source ids (K-001 stays exact).
      const lower = id.toLowerCase()
      const alt = kb.sources.sources.find((s) => s.id === lower)
      if (alt) {
        process.stdout.write((asJson ? JSON.stringify({ type: 'source', record: alt }, null, 2) : formatRecord('source', alt)) + '\n')
        return 0
      }
      process.stderr.write(`kb: no source or decision with id '${id}' (try: node tools/kb.mjs list)\n`)
      return 1
    }
    process.stdout.write((asJson ? JSON.stringify(found, null, 2) : formatRecord(found.type, found.record)) + '\n')
    return 0
  }
  process.stderr.write(`kb: unknown command '${command}'\n${USAGE}\n`)
  return 1
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  // Piping into `head` closes stdout early; exit quietly instead of crashing.
  process.stdout.on('error', (err) => {
    if (err.code === 'EPIPE') process.exit(0)
    throw err
  })
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (e) {
    process.stderr.write(`kb: ${e && e.stack ? e.stack : String(e)}\n`)
    process.exitCode = 1
  }
}
