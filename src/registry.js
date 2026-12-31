// Versioned local registry storage and HTTP read-only distribution.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { addPackage } from './project.js'

function validate(name, version) {
  if (!/^[a-z][a-z0-9_-]*$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Expected a package name and numeric major.minor.patch version')
}
export function publishPackage(packageDir, registry) {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'romeo-package.json'), 'utf8'))
  validate(manifest.name, manifest.version)
  const target = join(resolve(registry), manifest.name, manifest.version)
  if (existsSync(target)) throw new Error('Version already published')
  const source = readFileSync(resolve(packageDir, manifest.entry), 'utf8')
  mkdirSync(target, { recursive: true })
  const record = { manifest: { ...manifest, entry: 'src.romeo' }, source }
  writeFileSync(join(target, 'package.json'), JSON.stringify(record, null, 2))
  return record.manifest
}
export function registryIndex(registry) {
  const root = resolve(registry)
  if (!existsSync(root)) return []
  const entries = []
  for (const name of readdirSync(root, { withFileTypes: true })) {
    if (!name.isDirectory()) continue
    for (const version of readdirSync(join(root, name.name), { withFileTypes: true })) {
      const file = join(root, name.name, version.name, 'package.json')
      if (version.isDirectory() && existsSync(file)) entries.push(JSON.parse(readFileSync(file, 'utf8')).manifest)
    }
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}
export function registryRecord(registry, name, version) {
  validate(name, version)
  return JSON.parse(readFileSync(join(resolve(registry), name, version, 'package.json'), 'utf8'))
}
// Export a read-only registry for any static web host.
export function exportRegistry(registry, output) {
  const root = resolve(output)
  if (existsSync(root) && readdirSync(root).length) throw new Error('Export directory must be empty')
  mkdirSync(root, { recursive: true })
  const entries = registryIndex(registry)
  writeFileSync(join(root, 'index'), JSON.stringify(entries))
  writeFileSync(join(root, '.nojekyll'), '')
  for (const entry of entries) {
    const dir = join(root, 'packages', entry.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, entry.version), JSON.stringify(registryRecord(registry, entry.name, entry.version)))
  }
  writeFileSync(join(root, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Romeo package registry</title><h1>Romeo packages</h1><ul id="packages"></ul>
<script>fetch('./index').then(r => r.json()).then(entries => {
  const list = document.getElementById('packages');
  for (const entry of entries) {
    const item = document.createElement('li');
    item.textContent = entry.name + '@' + entry.version;
    list.appendChild(item);
  }
});</script></html>`)
  return entries.length
}
export function serveRegistry(registry, port = 8083, address = '127.0.0.1') {
  const server = createServer((req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      const parts = path.split('/')
      let value
      if (req.method === 'GET' && path === '/index') value = registryIndex(registry)
      else if (req.method === 'GET' && parts.length === 4 && parts[1] === 'packages')
        value = registryRecord(registry, parts[2], parts[3])
      else throw new Error('Not found')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    } catch {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
    }
  })
  return server.listen(port, address)
}
export async function installVersion(spec, registry, project) {
  const at = spec.lastIndexOf('@')
  const name = spec.slice(0, at), version = spec.slice(at + 1)
  validate(name, version)
  let record
  if (/^https?:\/\//.test(registry)) {
    const response = await fetch(registry.replace(/\/$/, '') + '/packages/' + name + '/' + version)
    if (!response.ok) throw new Error('Registry returned ' + response.status)
    record = await response.json()
  } else record = registryRecord(registry, name, version)
  if (record.manifest.name !== name || record.manifest.version !== version)
    throw new Error('Registry package identity mismatch')
  const temp = mkdtempSync(join(tmpdir(), 'romeo-package-'))
  try {
    writeFileSync(join(temp, 'romeo-package.json'), JSON.stringify({ ...record.manifest, entry: 'src.romeo' }))
    writeFileSync(join(temp, 'src.romeo'), record.source)
    return addPackage(temp, project)
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
