// Tiny static file server for the Romeo playground (no dependencies).
// Serves the project root so /playground/ can import /src/*.js as ES modules.
//
//   node scripts/serve.js [port]      (default 8080, or PORT env var)
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.argv[2] || process.env.PORT || 8080)
const HOST = '127.0.0.1'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.romeo': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

const server = createServer(async (req, res) => {
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...headers })
    res.end(req.method === 'HEAD' ? undefined : body)
  }
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'method not allowed\n')
    const url = new URL(req.url, `http://${req.headers.host || HOST}`)
    let pathname = decodeURIComponent(url.pathname)
    if (pathname === '/') return send(302, '', { Location: '/playground/' })
    if (pathname.endsWith('/')) pathname += 'index.html'

    const target = resolve(ROOT, '.' + normalize('/' + pathname))
    if (target !== ROOT && !target.startsWith(ROOT + sep)) return send(403, 'forbidden\n')

    let info
    try {
      info = await stat(target)
    } catch {
      return send(404, `not found: ${pathname}\n`)
    }
    if (info.isDirectory()) return send(302, '', { Location: url.pathname + '/' })
    const body = await readFile(target)
    return send(200, body, {
      'Content-Type': TYPES[extname(target).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
    })
  } catch (e) {
    return send(500, `server error: ${e.message}\n`)
  }
})

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`romeo: port ${PORT} is already in use; try: node scripts/serve.js ${PORT + 1}`)
  } else {
    console.error(`romeo: ${e.message}`)
  }
  process.exit(1)
})

server.listen(PORT, HOST, () => {
  console.log(`Romeo playground: http://${HOST}:${PORT}/playground/`)
  console.log('Press Ctrl+C to stop.')
})
