import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentContext, inspectAgentFile, verifyAgentFile } from '../src/agent.js'
import { mapProject } from '../src/project-map.js'
import { installAgentFiles } from '../src/agent-files.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-agent-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('agent context exposes real examples and catalog', () => {
  assert.ok(agentContext('ai').examples[0].source.includes('ai_tape'))
  assert.ok(agentContext('packages').packages.some(p => p.name === 'autodiff'))
  assert.throws(() => agentContext('unknown'))
})
test('project context summarizes files, manifest, lock state and AI workflow as JSON', t => {
  const dir = fixture(t)
  writeFileSync(join(dir, 'romeo.json'), JSON.stringify({ name: 'sample', dependencies: {} }))
  writeFileSync(join(dir, 'main.romeo'), 'use "math"\nfn main() {}\n')
  const context = agentContext('project', dir)
  assert.equal(context.root, dir)
  assert.equal(context.manifest.name, 'sample')
  assert.ok(context.sourceFiles.includes('main.romeo'))
  assert.deepEqual(context.imports, ['math'])
  assert.equal(context.packageStatus.locked, false)
  assert.ok(context.stableDiagnosticCodes.E3001)
  assert.ok(context.workflow.includes('romeo agent verify FILE --seed 1 --cases 100'))

  const cli = spawnSync(process.execPath, ['src/cli.js', 'agent', 'context', 'project', dir], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8'
  })
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(JSON.parse(cli.stdout).topic, 'project')
})
test('project map returns compact APIs within a requested context budget', t => {
  const dir = fixture(t)
  writeFileSync(join(dir, 'main.romeo'), `/// Add a fixed amount.
fn add(a: i32, b: i32) -> i32 { a + b }
struct Point { x: i32, y: i32 }
`)
  writeFileSync(join(dir, 'other.romeo'), 'fn twice(x: i32) -> i32 { x * 2 }\n')
  const report = mapProject(dir, { maxFiles: 10, maxTokens: 1000 })
  assert.equal(report.shownFiles, 2)
  assert.ok(report.estimatedTokens <= 1000)
  assert.equal(report.files[0].symbols[0].signature, 'fn add(a: i32, b: i32) -> i32')
  assert.equal(report.files[0].symbols[0].doc, 'Add a fixed amount.')
  assert.equal(report.files[0].symbols[1].signature, 'struct Point')

  const cli = spawnSync(process.execPath, ['src/cli.js', 'agent', 'map', dir, '--max-tokens', '1000', '--json'], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8'
  })
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(JSON.parse(cli.stdout).shownFiles, 2)
  assert.throws(() => mapProject(dir, { maxTokens: 127 }), /maxTokens/)
})
test('agent installation preserves existing instructions', t => {
  const dir = fixture(t)
  writeFileSync(join(dir, 'AGENTS.md'), 'Existing instructions')
  const result = installAgentFiles(dir)
  assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), 'Existing instructions')
  assert.ok(existsSync(join(dir, '.agents/skills/romeo/SKILL.md')))
  assert.equal(result.created.length, 2)
  assert.equal(installAgentFiles(dir).created.length, 0)
})
test('agent inspection and verification report tests and diagnostics', async t => {
  const file = join(fixture(t), 'main.romeo')
  writeFileSync(file, 'fn add(a: i32, b: i32) -> i32 { a + b }\nfn test_add() -> bool { add(2, 3) == 5 }')
  assert.equal(inspectAgentFile(file).functions[0].name, 'add')
  let report = await verifyAgentFile(file)
  assert.equal(report.ok, true)
  assert.equal(report.tested, true)
  writeFileSync(file, 'fn main() -> i32 { true }')
  report = await verifyAgentFile(file)
  assert.equal(report.ok, false)
  assert.ok(report.diagnostics.length)
})
test('agent verification distinguishes no tests from passing tests', async t => {
  const file = join(fixture(t), 'main.romeo')
  writeFileSync(file, 'fn add(a: i32) -> i32 { a + 1 }')
  const report = await verifyAgentFile(file)
  assert.equal(report.ok, true)
  assert.equal(report.tested, false)
})
