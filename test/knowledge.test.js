// Romeo knowledge base tests: schema validation, search, show and the kb CLI.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadKb, validateKb, searchKb, findRecord, formatRecord, formatSearchResults } from '../tools/kb.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const kb = loadKb()
const cli = (args) => spawnSync(process.execPath, ['tools/kb.mjs', ...args], { cwd: ROOT, encoding: 'utf8' })
const clone = () => structuredClone(kb)

const OFFICIAL_DOC_URLS = [
  'https://docs.python.org/3/',
  'https://doc.rust-lang.org/reference/',
  'https://go.dev/ref/spec',
  'https://ziglang.org/documentation/',
  'https://docs.julialang.org/',
  'https://docs.swift.org/swift-book/',
  'https://llvm.org/docs/',
  'https://mlir.llvm.org/docs/',
  'https://tree-sitter.github.io/tree-sitter/',
  'https://webassembly.github.io/spec/',
  'https://clang.llvm.org/docs/',
  'https://github.com/anomalyco/blood',
]
const OFFICIAL_REPO_URLS = [
  'https://github.com/python/cpython',
  'https://github.com/rust-lang/rust',
  'https://github.com/golang/go',
  'https://github.com/ziglang/zig',
  'https://github.com/JuliaLang/julia',
  'https://github.com/swiftlang/swift',
  'https://github.com/llvm/llvm-project',
  'https://github.com/tree-sitter/tree-sitter',
  'https://github.com/WebAssembly/spec',
  'https://github.com/anomalyco/blood',
]
const RESEARCH_TOPICS = ['grammar', 'types', 'compiler', 'runtime', 'memory', 'concurrency', 'stdlib', 'performance', 'security', 'ecosystem', 'tooling', 'interop']

function hasError(errors, text) {
  assert.ok(errors.some((e) => e.includes(text)), `expected an error containing ${JSON.stringify(text)}, got:\n${errors.join('\n')}`)
}

// ── validation ───────────────────────────────────────────────────────────────────────────────
describe('knowledge base validation', () => {
  test('the committed knowledge base validates', () => {
    assert.deepEqual(validateKb(kb, { root: ROOT }), [])
  })

  test('kb version is consistent across files, changelog and README', () => {
    assert.match(kb.sources.kbVersion, /^kb-\d{4}-\d{2}-\d{2}\.\d+$/)
    assert.equal(kb.sources.kbVersion, kb.decisions.kbVersion)
    assert.match(kb.sources.retrieved, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(kb.changelog.includes(`## ${kb.sources.kbVersion}`), 'CHANGELOG.md must have an entry for the current version')
    assert.ok(kb.readme.includes(kb.sources.kbVersion), 'README.md should mention the current version')
  })

  test('the 12 official documentation URLs and source repositories are recorded', () => {
    const urls = new Set(kb.sources.sources.map((s) => s.url))
    const repos = new Set(kb.sources.sources.map((s) => s.repo).filter(Boolean))
    for (const url of OFFICIAL_DOC_URLS) assert.ok(urls.has(url), `missing documentation URL ${url}`)
    for (const url of OFFICIAL_REPO_URLS) assert.ok(repos.has(url), `missing repository URL ${url}`)
    for (const s of kb.sources.sources) {
      assert.match(s.url, /^https:\/\//, s.id)
      if (s.repo !== null) assert.match(s.repo, /^https:\/\//, s.id)
    }
  })

  test('sources carry license, verification metadata, focus topics and findings', () => {
    assert.equal(kb.sources.sources.length, 18)
    for (const s of kb.sources.sources) {
      assert.ok(s.license.length > 0, `${s.id}: license`)
      assert.ok(s.licenseEvidence.length > 0, `${s.id}: licenseEvidence`)
      assert.match(s.verified.date, /^\d{4}-\d{2}-\d{2}$/, s.id)
      assert.ok(s.focus.length > 0, `${s.id}: focus`)
      assert.ok(s.findings.length > 0, `${s.id}: findings`)
      assert.ok(s.romeoTakeaways.length > 0, `${s.id}: takeaways`)
      assert.ok(Array.isArray(s.caveats), `${s.id}: caveats`)
      for (const t of s.focus) assert.ok(RESEARCH_TOPICS.includes(t), `${s.id}: focus topic ${t}`)
      for (const f of s.findings) assert.ok(RESEARCH_TOPICS.includes(f.topic), `${s.id}: finding topic ${f.topic}`)
    }
  })

  test('license findings match the evidence gathered on 2026-12-30', () => {
    const byId = Object.fromEntries(kb.sources.sources.map((s) => [s.id, s]))
    assert.equal(byId.cpython.license, 'PSF-2.0')
    assert.equal(byId['python-docs'].license, 'PSF-2.0')
    assert.equal(byId.rust.license, 'MIT OR Apache-2.0')
    assert.equal(byId.go.license, 'BSD-3-Clause')
    assert.equal(byId.zig.license, 'MIT')
    assert.equal(byId.julia.license, 'MIT')
    assert.match(byId.swift.license, /Apache-2\.0.*Runtime Library Exception/)
    assert.equal(byId.llvm.license, 'Apache-2.0 WITH LLVM-exception')
    assert.equal(byId.mlir.license, 'Apache-2.0 WITH LLVM-exception')
    assert.equal(byId.clang.license, 'Apache-2.0 WITH LLVM-exception')
    assert.equal(byId['tree-sitter'].license, 'MIT')
    assert.match(byId['wasm-spec'].license, /W3C.*Apache-2\.0/)
    assert.equal(byId.blood.license, 'MIT')
    assert.ok(byId.blood.caveats.join(' ').toLowerCase().includes('pre-alpha'))
    assert.ok(byId.zig.caveats.concat(byId.zig.verified.note).join(' ').includes('Codeberg'))
    assert.ok(byId.mlir.verified.note.includes('llvm/llvm-project'))
  })

  test('findings cover all 12 research topics', () => {
    const covered = new Set()
    for (const s of kb.sources.sources) for (const f of s.findings) covered.add(f.topic)
    for (const t of RESEARCH_TOPICS) assert.ok(covered.has(t), `no finding covers topic ${t}`)
    assert.deepEqual([...kb.sources.topics].sort(), [...RESEARCH_TOPICS].sort())
  })

  test('decisions have the required shape and status counts', () => {
    const ds = kb.decisions.decisions
    assert.equal(ds.length, 25)
    const ids = ds.map((d) => d.id)
    assert.equal(new Set(ids).size, ids.length)
    const counts = {}
    for (const d of ds) {
      counts[d.status] = (counts[d.status] || 0) + 1
      for (const key of ['title', 'area', 'origin', 'purpose', 'licenseConsideration', 'romeoDesign', 'performance', 'safety', 'cost', 'compatibility']) {
        assert.ok(typeof d[key] === 'string' && d[key].length > 0, `${d.id}: ${key}`)
      }
      assert.ok(Array.isArray(d.benefits) && d.benefits.length > 0, `${d.id}: benefits`)
      assert.ok(Array.isArray(d.limitations) && d.limitations.length > 0, `${d.id}: limitations`)
      assert.ok(kb.decisions.areas.includes(d.area), `${d.id}: area ${d.area}`)
      for (const s of d.sources) assert.ok(kb.sources.sources.some((x) => x.id === s), `${d.id}: unknown source ${s}`)
      assert.match(d.date, /^\d{4}-\d{2}-\d{2}$/, d.id)
    }
    assert.deepEqual(counts, { implemented: 6, future: 13, experimental: 2, rejected: 4 })
  })

  test('implemented decisions name their version and cite real evidence files', () => {
    const implemented = kb.decisions.decisions.filter((d) => d.status === 'implemented')
    assert.deepEqual(implemented.map((d) => d.id), ['K-001', 'K-002', 'K-003', 'K-004', 'K-023', 'K-025'])
    for (const d of implemented) {
      assert.equal(d.implementedIn, ['K-004', 'K-023', 'K-025'].includes(d.id) ? '0.5.0' : '0.4.0')
      assert.ok(d.evidence.length > 0, `${d.id}: evidence`)
      for (const p of d.evidence) assert.ok(existsSync(join(ROOT, p)), `${d.id}: missing evidence ${p}`)
      assert.ok(kb.readme.includes(d.id) || kb.changelog.includes(d.id), `${d.id} should be mentioned in the KB docs`)
    }
    const k1 = implemented.find((d) => d.id === 'K-001')
    for (const p of ['src/runner.js', 'src/checker.js', 'src/wasm.js', 'test/strings_iter.test.js', 'examples/text.romeo']) assert.ok(k1.evidence.includes(p), p)
    const k2 = implemented.find((d) => d.id === 'K-002')
    for (const p of ['src/parser.js', 'test/strings_iter.test.js']) assert.ok(k2.evidence.includes(p), p)
    const k3 = implemented.find((d) => d.id === 'K-003')
    for (const p of ['knowledge/sources.json', 'knowledge/decisions.json', 'tools/kb.mjs']) assert.ok(k3.evidence.includes(p), p)
  })

  test('rejected and future decisions are recorded distinctly', () => {
    const byId = Object.fromEntries(kb.decisions.decisions.map((d) => [d.id, d]))
    for (const id of ['K-006', 'K-007', 'K-008', 'K-009']) assert.equal(byId[id].status, 'rejected', id)
    for (const id of ['K-012', 'K-013']) assert.equal(byId[id].status, 'experimental', id)
    for (const id of ['K-005', 'K-010', 'K-011', 'K-014', 'K-015', 'K-016', 'K-017', 'K-018', 'K-019', 'K-020', 'K-021', 'K-022', 'K-024']) {
      assert.equal(byId[id].status, 'future', id)
      assert.equal(byId[id].implementedIn, undefined, `${id} must not claim a version`)
      assert.deepEqual(byId[id].evidence, [], `${id} must not claim evidence`)
    }
  })

  test('validation catches broken records', () => {
    {
      const bad = clone()
      bad.sources.sources.push({ ...bad.sources.sources[0] })
      hasError(validateKb(bad, { root: ROOT }), 'duplicate source id')
    }
    {
      const bad = clone()
      bad.sources.sources[0].url = 'http://example.com/'
      hasError(validateKb(bad, { root: ROOT }), 'url must be an https URL')
    }
    {
      const bad = clone()
      bad.sources.sources[0].license = ''
      hasError(validateKb(bad, { root: ROOT }), 'license must be a non-empty string')
    }
    {
      const bad = clone()
      bad.sources.sources[0].licenseEvidence = ''
      hasError(validateKb(bad, { root: ROOT }), 'licenseEvidence must be a non-empty string')
    }
    {
      const bad = clone()
      bad.sources.sources[0].verified.date = 'today'
      hasError(validateKb(bad, { root: ROOT }), 'verified.date must be an ISO date')
    }
    {
      const bad = clone()
      bad.sources.sources[0].focus = ['astrology']
      hasError(validateKb(bad, { root: ROOT }), "focus topic 'astrology' is not in topics")
    }
    {
      const bad = clone()
      bad.sources.topics.push('astrology')
      hasError(validateKb(bad, { root: ROOT }), "topic 'astrology' is not covered by any finding")
    }
    {
      const bad = clone()
      bad.decisions.decisions[0].sources = ['no-such-source']
      hasError(validateKb(bad, { root: ROOT }), "cites unknown source 'no-such-source'")
    }
    {
      const bad = clone()
      bad.decisions.decisions[0].status = 'maybe'
      hasError(validateKb(bad, { root: ROOT }), 'is not one of')
    }
    {
      const bad = clone()
      bad.decisions.kbVersion = 'kb-1999-01-01.1'
      hasError(validateKb(bad, { root: ROOT }), 'does not match sources.json')
    }
    {
      const bad = clone()
      bad.changelog = '# no versions here\n'
      hasError(validateKb(bad, { root: ROOT }), 'does not mention the current version')
    }
    {
      const bad = clone()
      bad.decisions.decisions.find((d) => d.id === 'K-001').evidence.push('src/does-not-exist.js')
      hasError(validateKb(bad, { root: ROOT }), "evidence path 'src/does-not-exist.js' does not exist")
    }
    {
      const bad = clone()
      bad.decisions.decisions.find((d) => d.id === 'K-001').evidence.push('../outside.js')
      hasError(validateKb(bad, { root: ROOT }), 'must be relative inside the repository')
    }
    {
      const bad = clone()
      const d = bad.decisions.decisions.find((x) => x.id === 'K-001')
      delete d.implementedIn
      hasError(validateKb(bad, { root: ROOT }), 'implemented decisions need implementedIn')
    }
    {
      const bad = clone()
      const d = bad.decisions.decisions.find((x) => x.id === 'K-001')
      d.evidence = []
      hasError(validateKb(bad, { root: ROOT }), 'implemented decisions need at least one evidence path')
    }
    {
      const bad = clone()
      bad.decisions.decisions.find((x) => x.id === 'K-005').implementedIn = '0.5.0'
      hasError(validateKb(bad, { root: ROOT }), 'implementedIn is only allowed on implemented decisions')
    }
    {
      const bad = clone()
      bad.decisions.decisions.find((x) => x.id === 'K-006').evidence = ['docs/ROMEO_SECURITY.md']
      hasError(validateKb(bad, { root: ROOT }), 'evidence is only allowed on implemented decisions')
    }
    {
      const bad = clone()
      bad.decisions.decisions = bad.decisions.decisions.filter((x) => x.id !== 'K-002')
      hasError(validateKb(bad, { root: ROOT }), 'required 0.4 decision K-002 is missing')
    }
    {
      const bad = clone()
      bad.sources.schema = 'other@1'
      hasError(validateKb(bad, { root: ROOT }), "schema must be 'romeo-kb-sources@1'")
    }
  })
})

// ── search ───────────────────────────────────────────────────────────────────────────────────
describe('knowledge base search', () => {
  test('search finds the implemented string decision for "string bytes"', () => {
    const results = searchKb(kb, 'string bytes')
    assert.ok(results.length > 0)
    assert.equal(results[0].id, 'K-001')
    assert.equal(results[0].type, 'decision')
    assert.equal(results[0].status, 'implemented')
    assert.equal(results[0].implementedIn, '0.4.0')
    assert.ok(results[0].snippet.length > 0 && results[0].snippet.length <= 120)
  })

  test('search finds the for-in decision for "for-in array"', () => {
    const results = searchKb(kb, 'for-in array')
    assert.equal(results[0].id, 'K-002')
    assert.equal(results[0].status, 'implemented')
  })

  test('search finds the knowledge base process decision', () => {
    const results = searchKb(kb, 'knowledge base searchable')
    assert.equal(results[0].id, 'K-003')
  })

  test('search finds future, experimental and rejected decisions by topic', () => {
    assert.equal(searchKb(kb, 'generics monomorphised')[0].id, 'K-004')
    assert.equal(searchKb(kb, 'typed IR optimisation pipeline')[0].id, 'K-014')
    assert.equal(searchKb(kb, 'translation frontends')[0].id, 'K-020')
    assert.equal(searchKb(kb, 'multiple dispatch')[0].id, 'K-013')
    assert.equal(searchKb(kb, 'comptime macros')[0].id, 'K-012')
    assert.equal(searchKb(kb, 'exceptions throw catch')[0].id, 'K-006')
    assert.equal(searchKb(kb, 'truthiness')[0].id, 'K-008')
    assert.equal(searchKb(kb, 'implicit numeric coercion')[0].id, 'K-009')
    assert.equal(searchKb(kb, 'wasm gc component model wasi')[0].id, 'K-019')
    assert.equal(searchKb(kb, 'ownership reclamation')[0].id, 'K-005')
    const rejected = searchKb(kb, 'exceptions')[0]
    assert.equal(rejected.status, 'rejected')
  })

  test('search finds sources by id, name and findings', () => {
    assert.equal(searchKb(kb, 'cpython')[0].id, 'cpython')
    assert.equal(searchKb(kb, 'Tree-sitter parsing')[0].id, 'tree-sitter')
    assert.equal(searchKb(kb, 'blood ownership services')[0].id, 'blood')
    const mlirHits = searchKb(kb, 'progressive lowering dialects')
    assert.equal(mlirHits[0].id, 'mlir')
    assert.equal(mlirHits[0].type, 'source')
  })

  test('decisions outrank incidental source mentions for an exact id query', () => {
    const results = searchKb(kb, 'K-001')
    assert.equal(results[0].id, 'K-001')
    const k2 = searchKb(kb, 'K-002')
    assert.equal(k2[0].id, 'K-002')
  })

  test('search results are sorted by descending score and carry snippets', () => {
    const results = searchKb(kb, 'string')
    assert.ok(results.length >= 5)
    for (let i = 1; i < results.length; i++) {
      assert.ok(results[i - 1].score >= results[i].score, `results not sorted at ${i}`)
    }
    for (const r of results) {
      assert.ok(r.id && r.title && r.type && typeof r.score === 'number' && r.score > 0)
      assert.ok(typeof r.snippet === 'string' && r.snippet.length > 0 && r.snippet.length <= 120)
    }
  })

  test('empty or unmatched queries return no results', () => {
    assert.deepEqual(searchKb(kb, ''), [])
    assert.deepEqual(searchKb(kb, '   '), [])
    assert.deepEqual(searchKb(kb, 'zzzzqqqq'), [])
    assert.deepEqual(searchKb(kb, null), [])
  })

  test('multi-word queries favour records that match every word', () => {
    const both = searchKb(kb, 'slice bounds')
    assert.equal(both[0].id, 'K-001')
    const first = searchKb(kb, 'bound')[0]
    assert.ok(first.score > 0)
  })
})

// ── records and formatting ───────────────────────────────────────────────────────────────────
describe('knowledge base records', () => {
  test('findRecord returns decisions, sources, and null for unknown ids', () => {
    assert.equal(findRecord(kb, 'K-001').type, 'decision')
    assert.equal(findRecord(kb, 'K-001').record.title, 'Byte-based strings: s[i], ordering, and helper builtins')
    assert.equal(findRecord(kb, 'rust-reference').type, 'source')
    assert.equal(findRecord(kb, 'rust-reference').record.name, 'The Rust Reference')
    assert.equal(findRecord(kb, 'nope'), null)
  })

  test('formatRecord prints the important fields of a decision and a source', () => {
    const decision = formatRecord('decision', findRecord(kb, 'K-002').record)
    assert.ok(decision.includes('K-002  for x in array'))
    assert.ok(decision.includes('status: implemented (0.4.0)'))
    assert.ok(decision.includes('evidence:'))
    assert.ok(decision.includes('test/strings_iter.test.js'))
    const source = formatRecord('source', findRecord(kb, 'wasm-spec').record)
    assert.ok(source.includes('WebAssembly specification'))
    assert.ok(source.includes('license: W3C'))
    assert.ok(source.includes('[runtime]'))
    assert.ok(source.includes('findings:'))
  })

  test('formatSearchResults prints one block per hit with score', () => {
    const text = formatSearchResults(searchKb(kb, 'for-in array').slice(0, 3))
    assert.ok(text.includes('K-002'))
    assert.ok(text.includes('[decision · implemented 0.4.0]'))
    assert.ok(text.includes('(score '))
  })

  test('every decision cites at least one source except the process decision is allowed to cite sources too', () => {
    // K-003 cites sources; every decision should be traceable to research in this KB.
    for (const d of kb.decisions.decisions) assert.ok(d.sources.length > 0, `${d.id} should cite at least one source`)
  })

  test('unimplemented decisions never claim a compiler version', () => {
    for (const d of kb.decisions.decisions) {
      if (d.status !== 'implemented') {
        assert.equal(d.implementedIn, undefined, d.id)
        assert.deepEqual(d.evidence, [], d.id)
      }
    }
  })
})

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────
describe('knowledge base CLI', () => {
  test('validate exits 0 and prints the counts', () => {
    const r = cli(['validate'])
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^ok: 18 sources, 25 decisions \(kb-\d{4}-\d{2}-\d{2}\.\d+\)\n$/)
  })

  test('validate --json reports ok and the counts', () => {
    const r = cli(['validate', '--json'])
    assert.equal(r.status, 0, r.stderr)
    const data = JSON.parse(r.stdout)
    assert.equal(data.ok, true)
    assert.equal(data.sources, 18)
    assert.equal(data.decisions, 25)
    assert.equal(data.kbVersion, kb.sources.kbVersion)
    assert.deepEqual(data.errors, [])
  })

  test('search prints ranked hits and supports --json', () => {
    const r = cli(['search', 'string', 'bytes'])
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout.split('\n')[0], /^K-001\s+\[decision · implemented 0\.4\.0\]/)
    const j = cli(['search', 'generics', '--json'])
    assert.equal(j.status, 0, j.stderr)
    const results = JSON.parse(j.stdout)
    assert.equal(results[0].id, 'K-004')
    assert.equal(results[0].status, 'implemented')
    assert.equal(results[0].implementedIn, '0.5.0')
  })

  test('search without a query fails with usage on stderr', () => {
    const r = cli(['search'])
    assert.equal(r.status, 1)
    assert.match(r.stderr, /search needs a query/)
    assert.equal(r.stdout, '')
  })

  test('list shows every decision and source', () => {
    const d = cli(['list', 'decisions'])
    assert.equal(d.status, 0, d.stderr)
    assert.equal(d.stdout.trim().split('\n').length, 25)
    assert.match(d.stdout, /^K-001\s+\[decision · implemented\]\s+Byte-based strings/m)
    const s = cli(['list', 'sources'])
    assert.equal(s.status, 0, s.stderr)
    assert.equal(s.stdout.trim().split('\n').length, 18)
    const all = cli(['list', '--json'])
    assert.equal(JSON.parse(all.stdout).length, 43)
    assert.equal(cli(['list', 'nope']).status, 1)
  })

  test('show prints a decision and a source', () => {
    const k1 = cli(['show', 'K-001'])
    assert.equal(k1.status, 0, k1.stderr)
    assert.ok(k1.stdout.includes('Byte-based strings'))
    assert.ok(k1.stdout.includes('status: implemented (0.4.0)'))
    assert.ok(k1.stdout.includes('src/runner.js'))
    const src = cli(['show', 'rust-reference'])
    assert.equal(src.status, 0, src.stderr)
    assert.ok(src.stdout.includes('license: MIT OR Apache-2.0'))
    const blood = cli(['show', 'blood'])
    assert.equal(blood.status, 0, blood.stderr)
    assert.ok(blood.stdout.includes('pre-alpha'))
    const j = cli(['show', 'K-002', '--json'])
    assert.equal(j.status, 0, j.stderr)
    assert.equal(JSON.parse(j.stdout).record.id, 'K-002')
  })

  test('show rejects unknown ids and missing arguments', () => {
    const unknown = cli(['show', 'K-999'])
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /no source or decision with id 'K-999'/)
    const missing = cli(['show'])
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /show needs an id/)
  })

  test('help, unknown commands and flags behave', () => {
    const help = cli(['--help'])
    assert.equal(help.status, 0)
    assert.match(help.stdout, /usage: node tools\/kb\.mjs/)
    const noArgs = cli([])
    assert.equal(noArgs.status, 0)
    assert.match(noArgs.stdout, /usage: node tools\/kb\.mjs/)
    const bad = cli(['frobnicate'])
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /unknown command 'frobnicate'/)
  })
})
