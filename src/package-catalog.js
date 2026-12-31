import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const bundled = fileURLToPath(new URL('../packages/', import.meta.url))
export const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const validName = name => typeof name === 'string' && /^[a-z][a-z0-9_-]*$/.test(name)
export const usePattern = /^use\s+"([a-z][a-z0-9_-]*)"\s*(?:(?:\/\/|#).*)?$/

export function hasUses(source) {
  return source.split('\n').some(line => usePattern.test(line.trimEnd()))
}

export function readPackage(dir) {
  const manifest = readJson(join(dir, 'romeo-package.json'))
  if (!validName(manifest.name) || typeof manifest.version !== 'string' || typeof manifest.entry !== 'string') {
    throw new Error('Invalid Romeo package manifest in ' + dir)
  }
  return { manifest, file: resolve(dir, manifest.entry) }
}

export function listPackages() {
  return readdirSync(bundled, { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => readPackage(join(bundled, d.name)).manifest)
}

