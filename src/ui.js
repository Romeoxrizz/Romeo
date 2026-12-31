// Responsive UI primitives shared by web, mobile PWA and desktop hosts.
// The app builder bundles the host runtime into generated applications.
import { instantiate } from './runner.js'
export const text = value => ({ type: 'text', value: String(value) })
export const button = (label, action) => ({ type: 'button', label: String(label), action })
export const input = (label, value = '') => ({ type: 'input', label: String(label), value: String(value) })
export const column = (...children) => ({ type: 'column', children: children.flat() })
export const row = (...children) => ({ type: 'row', children: children.flat() })

export function renderWidget(widget, dispatch, doc = document) {
  if (!widget || typeof widget !== 'object') throw new Error('Expected a UI widget')
  if (widget.type === 'text') {
    const el = doc.createElement('p')
    el.textContent = widget.value
    return el
  }
  if (widget.type === 'button') {
    const el = doc.createElement('button')
    el.type = 'button'
    el.textContent = widget.label
    el.addEventListener('click', () => dispatch(widget.action))
    return el
  }
  if (widget.type === 'input') {
    const form = doc.createElement('form')
    const label = doc.createElement('label')
    const field = doc.createElement('input')
    const submit = doc.createElement('button')
    label.textContent = widget.label
    field.value = widget.value
    submit.type = 'submit'
    submit.textContent = 'Apply'
    label.append(field)
    form.className = 'romeo-column'
    form.append(label, submit)
    form.addEventListener('submit', event => {
      event.preventDefault()
      dispatch({ type: 'input', value: field.value })
    })
    return form
  }
  if (widget.type === 'column' || widget.type === 'row') {
    const el = doc.createElement('div')
    el.className = 'romeo-' + widget.type
    for (const child of widget.children) el.append(renderWidget(child, dispatch, doc))
    return el
  }
  throw new Error('Unknown UI widget: ' + widget.type)
}

export function readRomeoString(memory, pointer) {
  const offset = pointer >>> 0
  const length = new DataView(memory.buffer).getUint32(offset, true)
  return new TextDecoder().decode(new Uint8Array(memory.buffer, offset + 4, length))
}

export function writeRomeoString(exports, value) {
  const bytes = new TextEncoder().encode(value)
  const pointer = exports.__alloc(bytes.length + 4) >>> 0
  if (!pointer) throw new Error('Could not allocate string')
  const buffer = exports.memory.buffer
  new DataView(buffer).setUint32(pointer, bytes.length, true)
  new Uint8Array(buffer, pointer + 4, bytes.length).set(bytes)
  return pointer
}

// Default app contract uses i32 state and action IDs. Custom render functions
// can compose the same widgets around any exported Romeo functions.
export function createRomeoView(exports) {
  for (const name of ['app_title', 'app_label', 'app_action']) {
    if (typeof exports[name] !== 'function') throw new Error('Missing Romeo export ' + name)
  }
  const string = ptr => readRomeoString(exports.memory, ptr)
  const title = string(exports.app_title())
  const initial = typeof exports.app_initial === 'function' ? exports.app_initial() : 0
  const count = typeof exports.app_button_count === 'function' ? exports.app_button_count() : 1
  let lastInput = ''
  return {
    title,
    initial,
    render(state) {
      const buttons = []
      for (let i = 0; i < count; i++) {
        const label = typeof exports.app_button_label === 'function' ? string(exports.app_button_label(i)) : 'Continue'
        buttons.push(button(label, i))
      }
      const fields = [text(string(exports.app_label(state)))]
      if (buttons.length) fields.push(row(...buttons))
      if (typeof exports.app_input === 'function') {
        const label = typeof exports.app_input_label === 'function' ? string(exports.app_input_label()) : 'Input'
        fields.push(input(label, lastInput))
      }
      return column(...fields)
    },
    dispatch(state, action) {
      if (action && action.type === 'input' && typeof exports.app_input === 'function') {
        lastInput = action.value
        return exports.app_input(state, writeRomeoString(exports, lastInput))
      }
      return exports.app_action(state, action)
    },
  }
}

export async function mountRomeoApp(root, bytes, options = {}) {
  const exports = await instantiate(bytes, { host: options.host, print: options.print ?? (() => {}) })
  const view = options.view ?? createRomeoView(exports)
  let state = view.initial
  const doc = root.ownerDocument
  function draw() {
    const heading = doc.createElement('h1')
    heading.textContent = view.title
    const dispatch = action => { state = view.dispatch(state, action); draw() }
    root.replaceChildren(heading, renderWidget(view.render(state), dispatch, doc))
  }
  draw()
  return { exports, getState: () => state }
}
