import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listPackages } from './package-catalog.js'
import { BUILTINS } from './builtins.js'
import { VERSION } from './version.js'
import { DIAGNOSTIC_CODES } from './diag.js'
import { packageStatus } from './project.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const examples = {
  syntax: ['examples/hello.romeo', 'examples/generics.romeo'],
  ai: ['examples/ai_linear.romeo', 'examples/ai_properties.romeo'],
  testing: ['examples/properties.romeo'],
}
function projectFiles(root) {
  const files = []
  const ignored = new Set(['.git', 'node_modules', 'target', 'dist', 'build', 'cache'])
  function walk(dir) {
    if (files.length >= 300) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name)) walk(join(dir, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.romeo')) {
        files.push(relative(root, join(dir, entry.name)).split('\\').join('/'))
      }
      if (files.length >= 300) return
    }
  }
  walk(root)
  return files.sort()
}

export function agentContext(topic = 'syntax', directory = process.cwd()) {
  if (topic === 'project') {
    const rootDir = resolve(directory)
    const manifestPath = join(rootDir, 'romeo.json')
    let manifest = null, manifestError = null
    if (existsSync(manifestPath)) {
      try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) }
      catch (error) { manifestError = error.message }
    }
    let packages = null
    try { packages = packageStatus(rootDir) } catch (error) { packages = { error: error.message } }
    const files = projectFiles(rootDir)
    const imports = new Set()
    for (const path of files) {
      const content = readFileSync(join(rootDir, path), 'utf8')
      for (const match of content.matchAll(/^use\s+"([a-z][a-z0-9_-]*)"/gm)) imports.add(match[1])
    }
    return {
      version: VERSION, topic, root: rootDir, manifest, manifestError,
      packageStatus: packages, sourceFiles: files, imports: [...imports].sort(),
      stableDiagnosticCodes: DIAGNOSTIC_CODES,
      workflow: [
        'romeo agent map . --max-tokens 6000',
        'romeo agent inspect FILE',
        'romeo check FILE --incremental --json',
        'romeo agent verify FILE --seed 1 --cases 100',
        'romeo test FILE',
        'npm test'
      ],
      templates: ['romeo init DIR', 'romeo ai new DIR'],
      testConvention: 'test_ functions take no arguments and return bool or void; prop_ functions take supported scalar inputs and return bool.'
    }
  }
  if (topic === 'packages') return { version: VERSION, topic, packages: listPackages().map(p => ({
    name: p.name, version: p.version, description: p.description ?? ''
  })) }
  if (!Object.hasOwn(examples, topic)) throw new Error('Topic must be syntax, ai, testing, packages or project')
  return { version: VERSION, topic, builtins: topic === 'syntax' ? [...BUILTINS].sort() : undefined,
    commands: ['romeo agent verify FILE', 'romeo run FILE', 'romeo interpret FILE', 'romeo test FILE'],
    examples: examples[topic].map(path => ({ path, source: readFileSync(join(root, path), 'utf8') })) }
}

