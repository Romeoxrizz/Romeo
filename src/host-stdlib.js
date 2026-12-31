// Node host services for Romeo's synchronous JSON host_call interface.
// Network requests are prepared before Romeo starts; process execution never uses a shell.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync, existsSync, renameSync, rmSync, realpathSync } from 'node:fs'
import { resolve, relative, isAbsolute, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'

function inside(root, path) {
  const full = resolve(root, path)
  let existing = full
  while (true) {
    try { existing = realpathSync(existing); break }
    catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
      const parent = dirname(existing)
      if (parent === existing) throw error
      existing = parent
    }
  }
  const canonicalRoot = realpathSync(root)
  const rel = relative(canonicalRoot, existing)
  if (rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel)) {
    throw new Error(`Path is outside the configured root: ${path}`)
  }
  return full
}

async function prepareHttp(requests, { timeoutMs, maxResponseBytes }) {
  const results = new Map()
  for (const [name, input] of Object.entries(requests ?? {})) {
    const request = typeof input === 'string' ? { url: input } : input
    if (!request || typeof request.url !== 'string') throw new TypeError(`HTTP request ${name} needs a url`)
    const response = await fetch(request.url, {
      method: request.method ?? 'GET', headers: request.headers, body: request.body,
      signal: AbortSignal.timeout(request.timeoutMs ?? timeoutMs), redirect: 'error'
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxResponseBytes) throw new Error(`HTTP response ${name} exceeds ${maxResponseBytes} bytes`)
    results.set(name, {
      status: response.status, ok: response.ok, url: response.url,
      headers: Object.fromEntries(response.headers.entries()), text: new TextDecoder().decode(bytes)
    })
  }
  return results
}

/** Create Node.js services for `host_call`. File access is confined to root.
 * Process commands are unavailable unless explicitly named in allowCommands.
 */
export async function createStandardHost({
  root = process.cwd(), urls = {}, http = urls, database,
  allowCommands = [], processTimeoutMs = 10_000, maxProcessOutputBytes = 1_048_576,
  httpTimeoutMs = 15_000, maxHttpResponseBytes = 8_388_608
} = {}) {
  const base = realpathSync(resolve(root))
  const responses = await prepareHttp(http, { timeoutMs: httpTimeoutMs, maxResponseBytes: maxHttpResponseBytes })
  const host = {
    file_read: ({ path }) => readFileSync(inside(base, path), 'utf8'),
    file_write: ({ path, text }) => {
      if (typeof text !== 'string') throw new TypeError('file_write text must be a string')
      const target = inside(base, path)
      mkdirSync(dirname(target), { recursive: true })
      const temp = `${target}.romeo-${process.pid}-${Math.random().toString(16).slice(2)}.tmp`
      try { writeFileSync(temp, text, { encoding: 'utf8', flag: 'wx' }); renameSync(temp, target) }
      catch (error) { try { rmSync(temp, { force: true }) } catch {} throw error }
      return true
    },
    directory_list: ({ path = '.' }) => readdirSync(inside(base, path), { withFileTypes: true })
      .map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other' }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    file_exists: ({ path }) => existsSync(inside(base, path)),
    file_stat: ({ path }) => {
      const info = statSync(inside(base, path))
      return { type: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other', size: info.size, modifiedMs: info.mtimeMs }
    },
    directory_create: ({ path }) => { mkdirSync(inside(base, path), { recursive: true }); return true },
    file_remove: ({ path }) => { rmSync(inside(base, path), { recursive: true }); return true },
    clock_ms: () => Date.now(),
    http_response: ({ name }) => {
      if (!responses.has(name)) throw new Error(`No prepared HTTP response: ${name}`)
      return responses.get(name)
    },
    process_run: ({ command, args = [], cwd = '.', input = '' }) => {
      if (!allowCommands.includes(command)) throw new Error(`Process command is not allowed: ${command}`)
      if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new TypeError('process args must be an array of strings')
      if (typeof input !== 'string') throw new TypeError('process input must be a string')
      const result = spawnSync(command, args, {
        cwd: inside(base, cwd), input, encoding: 'utf8', shell: false,
        timeout: processTimeoutMs, maxBuffer: maxProcessOutputBytes, windowsHide: true
      })
      if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`)
      return { status: result.status, signal: result.signal, stdout: result.stdout, stderr: result.stderr }
    }
  }
  let db
  if (database) {
    const { DatabaseSync } = await import('node:sqlite')
    db = new DatabaseSync(inside(base, database))
    host.db_query = ({ sql, params = [] }) => db.prepare(sql).all(...params)
    host.db_execute = ({ sql, params = [] }) => {
      const result = db.prepare(sql).run(...params)
      return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) }
    }
  }
  return { host, close: () => db?.close() }
}
