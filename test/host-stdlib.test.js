import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStandardHost } from '../src/host-stdlib.js'

test('standard host confines and atomically writes filesystem operations', async () => {
  const root = mkdtempSync(join(tmpdir(), 'romeo-host-'))
  const outside = mkdtempSync(join(tmpdir(), 'romeo-host-outside-'))
  const { host } = await createStandardHost({ root })
  try {
    assert.equal(host.file_write({ path: 'nested/a.txt', text: 'hello' }), true)
    assert.equal(host.file_read({ path: 'nested/a.txt' }), 'hello')
    assert.deepEqual(host.directory_list({ path: 'nested' }), [{ name: 'a.txt', type: 'file' }])
    assert.equal(host.file_exists({ path: 'nested/a.txt' }), true)
    assert.equal(host.file_stat({ path: 'nested/a.txt' }).size, 5)
    assert.throws(() => host.file_read({ path: '../outside' }), /outside the configured root/)
    symlinkSync(outside, join(root, 'escape'), 'dir')
    assert.throws(() => host.file_write({ path: 'escape/secret.txt', text: 'no' }), /outside the configured root/)
    host.file_remove({ path: 'nested/a.txt' })
    assert.equal(host.file_exists({ path: 'nested/a.txt' }), false)
    assert.equal(existsSync(join(root, 'nested', 'a.txt')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('process host requires an allowlist and does not use a shell', async () => {
  const root = mkdtempSync(join(tmpdir(), 'romeo-process-'))
  const denied = await createStandardHost({ root })
  assert.throws(() => denied.host.process_run({ command: process.execPath, args: ['-e', 'process.exit(0)'] }), /not allowed/)
  const permitted = await createStandardHost({ root, allowCommands: [process.execPath] })
  try {
    const result = permitted.host.process_run({ command: process.execPath, args: ['-e', 'process.stdout.write("safe")'] })
    assert.equal(result.status, 0)
    assert.equal(result.stdout, 'safe')
    assert.throws(() => permitted.host.process_run({ command: process.execPath, args: ['-e', ''], cwd: '..' }), /outside the configured root/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('prepared HTTP services return structured response data', async t => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async url => new Response('ok', { status: 201, headers: { 'content-type': 'text/plain' } })
  try {
    const { host } = await createStandardHost({ root: tmpdir(), http: { example: { url: 'https://example.test/' } } })
    assert.deepEqual(host.http_response({ name: 'example' }), {
      status: 201, ok: true, url: '', headers: { 'content-type': 'text/plain' }, text: 'ok'
    })
    assert.throws(() => host.http_response({ name: 'missing' }), /No prepared HTTP response/)
  } finally { globalThis.fetch = originalFetch }
})
