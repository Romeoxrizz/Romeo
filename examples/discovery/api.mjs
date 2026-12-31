import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { compile } from '../../src/index.js'
import { instantiate } from '../../src/runner.js'
const source = readFileSync(new URL('./api.romeo', import.meta.url), 'utf8')
const result = compile(source)
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const romeo = await instantiate(result.wasm)
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const price = Number(url.searchParams.get('price'))
  const rate = Number(url.searchParams.get('rate'))
  if (url.pathname !== '/price' || !url.searchParams.has('price') ||
      !url.searchParams.has('rate') || !Number.isFinite(price) || !Number.isFinite(rate)) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Use /price?price=100&rate=0.2' }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ total: romeo.price_with_tax(price, rate) }))
})
server.listen(8082, '127.0.0.1', () => console.log('Local API http://127.0.0.1:8082/price?price=100&rate=0.2'))
