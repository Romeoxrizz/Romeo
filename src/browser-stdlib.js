// Browser host services for Romeo's synchronous JSON host_call interface.
// HTTP is prepared asynchronously at construction time; Romeo calls stay synchronous.
export async function createBrowserHost({ document = globalThis.document, http = {}, files = {}, httpTimeoutMs = 15_000, maxHttpResponseBytes = 8_388_608, maxQueuedEvents = 1024 } = {}) {
  if (!document) throw new Error('Browser UI services require a DOM document')
  if (!Number.isInteger(maxQueuedEvents) || maxQueuedEvents < 1) throw new TypeError('maxQueuedEvents must be a positive integer')
  const responses = new Map()
  for (const [name, input] of Object.entries(http)) {
    const request = typeof input === 'string' ? { url: input } : input
    if (!request || typeof request.url !== 'string') throw new TypeError(`HTTP request ${name} needs a url`)
    const response = await fetch(request.url, {
      method: request.method ?? 'GET', headers: request.headers, body: request.body,
      signal: AbortSignal.timeout(request.timeoutMs ?? httpTimeoutMs), redirect: 'error'
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxHttpResponseBytes) throw new Error(`HTTP response ${name} exceeds ${maxHttpResponseBytes} bytes`)
    responses.set(name, {
      status: response.status, ok: response.ok, url: response.url,
      headers: Object.fromEntries(response.headers.entries()), text: new TextDecoder().decode(bytes)
    })
  }
  const cleanPath = path => {
    if (typeof path !== 'string' || !path || path.includes('\\') || path.startsWith('/') || path.split('/').some(part => part === '..' || part === '.'))
      throw new TypeError('Browser virtual file path must be a relative path without dot segments')
    return path
  }
  const virtualFiles = new Map()
  for (const [path, input] of files instanceof Map ? files : Object.entries(files)) {
    const value = typeof input === 'string' ? input : input && typeof input.text === 'function' ? await input.text() : null
    if (value === null) throw new TypeError(`Browser file ${path} must be text or a File/Blob`)
    virtualFiles.set(cleanPath(path), value)
  }
  const queues = new Map()
  const bindings = new Map()
  const element = selector => {
    if (typeof selector !== 'string' || !selector) throw new TypeError('UI selector must be a non-empty string')
    const found = document.querySelector(selector)
    if (!found) throw new Error(`UI element not found: ${selector}`)
    return found
  }
  const host = {
      file_read: ({ path }) => {
        const key = cleanPath(path)
        if (!virtualFiles.has(key)) throw new Error(`Browser file not found: ${key}`)
        return virtualFiles.get(key)
      },
      file_write: ({ path, text }) => {
        const key = cleanPath(path)
        if (typeof text !== 'string') throw new TypeError('file_write text must be a string')
        virtualFiles.set(key, text)
        return true
      },
      file_exists: ({ path }) => virtualFiles.has(cleanPath(path)),
      file_remove: ({ path }) => virtualFiles.delete(cleanPath(path)),
      directory_list: ({ path = '' }) => {
        const prefix = path ? cleanPath(path) + '/' : ''
        const entries = new Map()
        for (const key of virtualFiles.keys()) {
          if (!key.startsWith(prefix)) continue
          const rest = key.slice(prefix.length)
          const slash = rest.indexOf('/')
          const name = slash < 0 ? rest : rest.slice(0, slash)
          entries.set(name, slash < 0 ? 'file' : 'directory')
        }
        return [...entries].map(([name, type]) => ({ name, type })).sort((a, b) => a.name.localeCompare(b.name))
      },
      file_snapshot: () => Object.fromEntries(virtualFiles),
      http_response: ({ name }) => {
        if (!responses.has(name)) throw new Error(`No prepared HTTP response: ${name}`)
        return responses.get(name)
      },
      ui_text: ({ selector }) => element(selector).textContent ?? '',
      ui_set_text: ({ selector, text }) => { element(selector).textContent = String(text); return true },
      ui_value: ({ selector }) => String(element(selector).value ?? ''),
      ui_set_value: ({ selector, value }) => { element(selector).value = String(value); return true },
      ui_set_visible: ({ selector, visible }) => {
        if (typeof visible !== 'boolean') throw new TypeError('visible must be a boolean')
        element(selector).hidden = !visible
        return true
      },
      ui_add_class: ({ selector, name }) => { element(selector).classList.add(name); return true },
      ui_remove: ({ selector }) => { element(selector).remove(); return true },
      ui_bind: ({ selector, event, name }) => {
        if (typeof event !== 'string' || !/^[a-z][a-z0-9:-]*$/.test(event)) throw new TypeError('UI event must be a lowercase DOM event name')
        if (typeof name !== 'string' || !name) throw new TypeError('UI event binding name must be non-empty')
        const previous = bindings.get(name)
        if (previous) previous.target.removeEventListener(previous.event, previous.listener)
        const target = element(selector)
        const listener = value => {
          const queue = queues.get(name) ?? []
          if (queue.length >= maxQueuedEvents) queue.shift()
          queue.push({ name, selector, event, value: String(value.target?.value ?? ''), checked: Boolean(value.target?.checked) })
          queues.set(name, queue)
        }
        target.addEventListener(event, listener)
        bindings.set(name, { target, event, listener })
        queues.set(name, [])
        return true
      },
      ui_event_next: ({ name }) => {
        const queue = queues.get(name)
        if (!queue) throw new Error(`Unknown UI event binding: ${name}`)
        return queue.shift() ?? null
      },
      ui_unbind: ({ name }) => {
        const binding = bindings.get(name)
        if (!binding) return false
        binding.target.removeEventListener(binding.event, binding.listener)
        bindings.delete(name)
        queues.delete(name)
        return true
      }
  }
  return { host, close: () => {
    for (const binding of bindings.values()) binding.target.removeEventListener(binding.event, binding.listener)
    bindings.clear()
    queues.clear()
  } }
}
