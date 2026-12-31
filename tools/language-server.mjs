// Minimal Language Server Protocol server over stdio.
import { fileURLToPath } from 'node:url'
import { diagnosticsFor, symbolsFor, documentSymbolsFor, wordAt, completions } from '../src/language-service.js'
import { VERSION } from '../src/version.js'

const documents = new Map()
let pending = Buffer.alloc(0), shutdown = false
function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
  process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n')
  process.stdout.write(body)
}
function filePath(uri) {
  try { return uri.startsWith('file:') ? fileURLToPath(uri) : null } catch { return null }
}
function publish(uri) {
  send({ method: 'textDocument/publishDiagnostics', params: {
    uri, diagnostics: diagnosticsFor(documents.get(uri) ?? '', filePath(uri)),
  } })
}
function handle(message) {
  const { id, method, params = {} } = message
  const reply = result => { if (id !== undefined) send({ id, result }) }
  const uri = params.textDocument?.uri
  const source = documents.get(uri) ?? ''
  switch (method) {
    case 'initialize': return reply({ capabilities: {
      textDocumentSync: 1, completionProvider: {}, hoverProvider: true, definitionProvider: true,
      documentSymbolProvider: true,
    }, serverInfo: { name: 'Romeo Language Server', version: VERSION } })
    case 'initialized': return
    case 'shutdown': shutdown = true; return reply(null)
    case 'exit': process.exit(shutdown ? 0 : 1)
    case 'textDocument/didOpen':
      documents.set(uri, params.textDocument.text); return publish(uri)
    case 'textDocument/didChange':
      documents.set(uri, params.contentChanges.at(-1).text); return publish(uri)
    case 'textDocument/didClose':
      documents.delete(uri)
      return send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [] } })
    case 'textDocument/completion':
      return reply(completions(source).map(label => ({ label })))
    case 'textDocument/documentSymbol':
      return reply(documentSymbolsFor(source).map(s => ({
        name: s.name, kind: s.kind, location: { uri, range: s.range },
      })))
    case 'textDocument/hover': {
      const symbol = symbolsFor(source).find(s => s.name === wordAt(source, params.position))
      return reply(symbol ? { contents: { kind: 'plaintext', value: symbol.signature } } : null)
    }
    case 'textDocument/definition': {
      const symbol = documentSymbolsFor(source).find(s => s.name === wordAt(source, params.position))
      return reply(symbol ? { uri, range: symbol.range } : null)
    }
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: 'Method not found' } })
  }
}
process.stdin.on('data', chunk => {
  pending = Buffer.concat([pending, chunk])
  for (;;) {
    const split = pending.indexOf('\r\n\r\n')
    if (split < 0) return
    const header = pending.subarray(0, split).toString('ascii')
    const match = /Content-Length:\s*(\d+)/i.exec(header)
    if (!match) { process.exitCode = 1; process.stdin.destroy(); return }
    const length = Number(match[1])
    if (pending.length < split + 4 + length) return
    const body = pending.subarray(split + 4, split + 4 + length).toString('utf8')
    pending = pending.subarray(split + 4 + length)
    try { handle(JSON.parse(body)) } catch (error) { process.stderr.write(error.message + '\n') }
  }
})
