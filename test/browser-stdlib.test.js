import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBrowserHost } from '../src/browser-stdlib.js'

test('browser host exposes safe text, value, visibility and class operations', async () => {
  const nodes = new Map()
  function node() {
    const listeners = new Map()
    return { textContent: '', value: '', hidden: false, removed: false, listeners,
      classList: { values: [], add(name) { this.values.push(name) } },
      addEventListener(name, listener) { listeners.set(name, listener) },
      removeEventListener(name) { listeners.delete(name) },
      remove() { this.removed = true } }
  }
  const document = { querySelector(selector) {
    if (selector === '#missing') return null
    if (!nodes.has(selector)) nodes.set(selector, node())
    return nodes.get(selector)
  } }
  const { host } = await createBrowserHost({ document })
  assert.equal(host.ui_set_text({ selector: '#status', text: '<b>literal</b>' }), true)
  assert.equal(host.ui_text({ selector: '#status' }), '<b>literal</b>')
  host.ui_set_value({ selector: '#name', value: 'Romeo' })
  assert.equal(host.ui_value({ selector: '#name' }), 'Romeo')
  host.ui_set_visible({ selector: '#status', visible: false })
  assert.equal(nodes.get('#status').hidden, true)
  host.ui_add_class({ selector: '#status', name: 'ready' })
  assert.deepEqual(nodes.get('#status').classList.values, ['ready'])
  host.ui_remove({ selector: '#status' })
  assert.equal(nodes.get('#status').removed, true)
  assert.throws(() => host.ui_text({ selector: '#missing' }), /not found/)
})

test('browser host reads and writes a confined virtual file set', async () => {
  const { host } = await createBrowserHost({ document: { querySelector: () => ({}) }, files: { 'notes/a.txt': 'hello' } })
  assert.equal(host.file_read({ path: 'notes/a.txt' }), 'hello')
  assert.equal(host.file_write({ path: 'notes/b.txt', text: 'world' }), true)
  assert.deepEqual(host.directory_list({ path: 'notes' }), [{ name: 'a.txt', type: 'file' }, { name: 'b.txt', type: 'file' }])
  assert.equal(host.file_exists({ path: 'notes/b.txt' }), true)
  assert.equal(host.file_remove({ path: 'notes/a.txt' }), true)
  assert.deepEqual(host.file_snapshot(), { 'notes/b.txt': 'world' })
  assert.throws(() => host.file_read({ path: '../secret' }), /relative path/)
})

test('browser host binds DOM events to a bounded queue Romeo can poll', async () => {
  const nodes = new Map()
  const document = { querySelector(selector) {
    if (!nodes.has(selector)) {
      const listeners = new Map()
      nodes.set(selector, { value: '', checked: false, listeners,
        addEventListener(name, listener) { listeners.set(name, listener) },
        removeEventListener(name) { listeners.delete(name) } })
    }
    return nodes.get(selector)
  } }
  const { host, close } = await createBrowserHost({ document, maxQueuedEvents: 2 })
  host.ui_bind({ selector: '#name', event: 'input', name: 'name-changed' })
  const target = nodes.get('#name')
  for (const value of ['a', 'b', 'c']) {
    target.value = value
    target.listeners.get('input')({ target })
  }
  assert.deepEqual(host.ui_event_next({ name: 'name-changed' }), {
    name: 'name-changed', selector: '#name', event: 'input', value: 'b', checked: false
  })
  assert.equal(host.ui_event_next({ name: 'name-changed' }).value, 'c')
  assert.equal(host.ui_event_next({ name: 'name-changed' }), null)
  assert.equal(host.ui_unbind({ name: 'name-changed' }), true)
  assert.equal(target.listeners.has('input'), false)
  close()
})
