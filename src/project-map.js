// Compact, budgeted project/API map for coding agents. It deliberately returns
// signatures and source locations rather than copying whole source files.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseStage } from './pipeline.js'

const ignoredDirs = new Set(['.git', 'node_modules', 'target', 'dist', 'build', 'cache', '.cache'])

function sourceFiles(root, limit) {
  const found = []
  let omitted = false
  function walk(dir) {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) }
    catch { return }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) walk(join(dir, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.romeo')) {
        if (found.length < limit) found.push(join(dir, entry.name))
        else omitted = true
      }
    }
  }
  walk(root)
  return { files: found, omitted }
}

function typeText(type) {
  if (type == null) return 'void'
  if (typeof type === 'string') return type
  if (type.kind === 'array') return `[${typeText(type.elem)}; ${typeof type.len === 'object' ? type.len.name : type.len}]`
  if (type.kind === 'name') return `${type.name}${type.args?.length ? `<${type.args.map(typeText).join(', ')}>` : ''}`
  return '?'
}

function docFor(lines, declarationLine) {
  const comments = []
  for (let index = declarationLine - 2; index >= 0 && comments.length < 3; index--) {
    const line = lines[index].trim()
    if (line.startsWith('///')) comments.unshift(line.replace(/^\/\/\/\s?/, ''))
    else if (line === '') continue
    else break
  }
  return comments.length ? comments.join(' ').slice(0, 180) : undefined
}

function inspectSource(path, root, source) {
  const imports = [...source.matchAll(/^\s*use\s+"([a-z][a-z0-9_-]*)"/gm)].map(match => match[1])
  const clean = source.replace(/^\s*use\s+"[a-z][a-z0-9_-]*"[^\n]*/gm, line => ' '.repeat(line.length))
  const parsed = parseStage(clean)
  const lines = source.split('\n')
  const symbols = []
  if (parsed.ast) {
    const ast = parsed.ast
    for (const fn of ast.fns) {
      const generic = fn.typeParams?.length ? `<${fn.typeParams.map(param => param.name).join(', ')}>` : ''
      const params = fn.params.map(param => `${param.name}: ${typeText(param.type)}`).join(', ')
      const returns = fn.ret ? ` -> ${typeText(fn.ret)}` : ''
      const effects = fn.needs?.length ? ` needs { ${fn.needs.map(effect => effect.name).join(', ')} }` : ''
      symbols.push({ kind: 'fn', name: fn.name, line: fn.line,
        signature: `fn ${fn.name}${generic}(${params})${returns}${effects}`, doc: docFor(lines, fn.line) })
    }
    for (const type of ast.structs) symbols.push({ kind: 'struct', name: type.name, line: type.line,
      signature: `struct ${type.name}${type.typeParams?.length ? `<${type.typeParams.map(param => param.name).join(', ')}>` : ''}`, doc: docFor(lines, type.line) })
    for (const type of ast.enums) symbols.push({ kind: 'enum', name: type.name, line: type.line,
      signature: `enum ${type.name}${type.typeParams?.length ? `<${type.typeParams.map(param => param.name).join(', ')}>` : ''}`, doc: docFor(lines, type.line) })
    for (const trait of ast.traits) symbols.push({ kind: 'trait', name: trait.name, line: trait.line,
      signature: `trait ${trait.name}`, doc: docFor(lines, trait.line) })
    for (const constant of ast.consts) symbols.push({ kind: 'const', name: constant.name, line: constant.line,
      signature: `const ${constant.name}${constant.type ? `: ${typeText(constant.type)}` : ''}`, doc: docFor(lines, constant.line) })
  }
  return { path: relative(root, path).split('\\').join('/'), bytes: Buffer.byteLength(source), imports,
    parsed: Boolean(parsed.ast), ...(parsed.ast ? {} : { parseError: parsed.errors[0]?.message }), symbols }
}

export function mapProject(directory = process.cwd(), { maxFiles = 500, maxTokens = 6000 } = {}) {
  const root = resolve(directory)
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 10000) throw new TypeError('maxFiles must be an integer from 1 to 10000')
  if (!Number.isInteger(maxTokens) || maxTokens < 128 || maxTokens > 100000) throw new TypeError('maxTokens must be an integer from 128 to 100000')
  const listing = sourceFiles(root, maxFiles)
  const files = []
  const imports = new Set()
  let sourceBytes = 0
  for (const path of listing.files) {
    const source = readFileSync(path, 'utf8')
    const file = inspectSource(path, root, source)
    sourceBytes += file.bytes
    for (const name of file.imports) imports.add(name)
    let included = file
    let candidate = [...files, included]
    const encodedBytes = Buffer.byteLength(JSON.stringify({ files: candidate, imports: [...imports] }))
    if (Math.ceil(encodedBytes / 4) > maxTokens) {
      if (files.length > 0) break
      const symbols = [...file.symbols]
      included = { ...file, symbols: [...symbols], omittedSymbols: 0 }
      while (included.symbols.length && Math.ceil(Buffer.byteLength(JSON.stringify({ files: [included], imports: [...imports] })) / 4) > maxTokens) {
        included.symbols.pop()
        included.omittedSymbols++
      }
      included.imports = included.imports.slice(0, 32)
      if (included.imports.length < file.imports.length) included.omittedImports = file.imports.length - included.imports.length
      candidate = [included]
    }
    files.push(included)
  }
  const result = { root, totalSourceFilesAtLeast: listing.files.length + (listing.omitted ? 1 : 0),
    sourceBytesScanned: sourceBytes, shownFiles: files.length, estimatedTokens: 0,
    truncated: listing.omitted || files.length < listing.files.length,
    imports: [...imports].sort(), files }
  const estimate = () => Math.ceil(Buffer.byteLength(JSON.stringify(result)) / 4)
  while (estimate() > maxTokens && result.files.length) {
    const last = result.files.at(-1)
    if (last.symbols.length) {
      last.symbols.pop()
      last.omittedSymbols = (last.omittedSymbols ?? 0) + 1
    } else if (last.imports.length) {
      last.imports.pop()
      last.omittedImports = (last.omittedImports ?? 0) + 1
    } else result.files.pop()
    result.shownFiles = result.files.length
    result.truncated = true
  }
  while (estimate() > maxTokens && result.imports.length) { result.imports.pop(); result.truncated = true }
  result.estimatedTokens = estimate()
  return result
}
