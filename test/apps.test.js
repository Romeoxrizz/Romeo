import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import { compile } from '../src/index.js'
import { buildApp, validateAppSource } from '../src/app-builder.js'
import { mountRomeoApp, text, button, column, row, renderWidget } from '../src/ui.js'

class Element {
  constructor(tag, doc) { this.tag = tag; this.ownerDocument = doc; this.children = []; this.events = {}; this.textContent = '' }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  addEventListener(name, handler) { this.events[name] = handler }
  click() { this.events.click?.() }
}
const doc = { createElement(tag) { return new Element(tag, doc) } }
const fixture = name => readFileSync(new URL('../examples/' + name + '.romeo', import.meta.url), 'utf8')
function binary(name) {
  const source = fixture(name)
  validateAppSource(source)
  const result = compile(source)
  assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'))
  return result.wasm
}
function find(el, tag) {
  if (el.tag === tag) return el
  for (const child of el.children) {
    const result = find(child, tag)
    if (result) return result
  }
}
test('widget composition and actions', () => {
  const actions = []
  const el = renderWidget(column(text('hello'), row(button('Go', 2))), x => actions.push(x), doc)
  find(el, 'button').click()
  assert.deepEqual(actions, [2])
})
test('counter app renders and handles actions', async () => {
  const root = doc.createElement('main')
  const app = await mountRomeoApp(root, binary('counter_app'))
  assert.equal(root.children[0].textContent, 'Romeo Counter')
  const buttons = root.children[1].children[1].children
  buttons[1].click()
  assert.equal(app.getState(), 1)
  assert.equal(root.children[1].children[0].textContent, 'Count: 1')
  root.children[1].children[1].children[2].click()
  assert.equal(app.getState(), 0)
})
test('input is passed to Romeo as UTF-8', async () => {
  const root = doc.createElement('main')
  const app = await mountRomeoApp(root, binary('input_app'))
  const form = find(root, 'form')
  find(form, 'input').value = 'é'
  form.events.submit({ preventDefault() {} })
  assert.equal(app.getState(), 2)
})
test('app contract reports missing or incorrect functions', () => {
  assert.throws(() => validateAppSource('fn main() {}'), /app_title/)
  assert.throws(() => validateAppSource('fn app_title() -> i32 { 1 }'), /app_title/)
})
test('all targets generate expected files and runnable browser bundle', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-app-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const wasm = binary('counter_app')
  for (const target of ['web', 'mobile', 'desktop', 'android', 'ios']) {
    const out = join(dir, target)
    buildApp(wasm, { target, output: out })
    const web = target === 'android' || target === 'ios' ? join(out, 'www') : out
    assert.ok(existsSync(join(web, 'index.html')))
    const bundle = readFileSync(join(web, 'app.js'), 'utf8')
    new vm.Script(bundle)
    if (target === 'mobile') assert.ok(existsSync(join(out, 'manifest.webmanifest')))
    if (target === 'desktop') assert.ok(existsSync(join(out, 'desktop.cjs')))
    if (target === 'android' || target === 'ios') assert.ok(existsSync(join(out, 'capacitor.config.json')))
    assert.throws(() => buildApp(wasm, { target, output: out }), /must be empty/)
    if (target === 'web') {
      const root = doc.createElement('main')
      const context = { root, wasm, WebAssembly, TextEncoder, TextDecoder, DataView, Uint8Array, document: doc }
      const code = bundle.split('const appBytes = Uint8Array.from(atob(')[0]
      const app = await vm.runInNewContext(code + '\nmountRomeoApp(root, wasm)', context)
      root.children[1].children[1].children[1].click()
      assert.equal(app.getState(), 1)
    }
  }
})
