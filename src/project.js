// Node project loader and local package management. The compiler remains host independent.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { parseStage, checkStage, emitStage } from './pipeline.js'
import { RomeoError } from './errors.js'

import { bundled, listPackages, readJson, readPackage, usePattern } from './package-catalog.js'
export { listPackages, hasUses } from './package-catalog.js'

const lockPath = root => join(root, 'romeo.lock')
const sha256 = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('hex')
function readLock(root) {
  const file = lockPath(root)
  if (!existsSync(file)) return null
  const lock = readJson(file)
  if (![1, 2].includes(lock.lockVersion) || !lock.packages || typeof lock.packages !== 'object') {
    throw new Error('Invalid romeo.lock: expected lockVersion 1 or 2 and a packages object')
  }
  return lock
}
function writeLock(root, manifest) {
  const packages = {}
  // Pin the whole bundled catalog as well as local overrides, so any `use`
  // resolution in the project has an immutable source and manifest digest.
  for (const item of listPackages().sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const name = item.name
    const dir = Object.hasOwn(manifest.dependencies ?? {}, name) ? resolve(root, manifest.dependencies[name]) : join(bundled, name)
    const pkg = readPackage(dir)
    packages[name] = {
      version: pkg.manifest.version,
      integrity: sha256(readFileSync(pkg.file)),
      manifestIntegrity: sha256(readFileSync(join(dir, 'romeo-package.json')))
    }
  }
  for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
    if (Object.hasOwn(packages, name)) continue
    const dir = resolve(root, manifest.dependencies[name])
    const pkg = readPackage(dir)
    packages[name] = {
      version: pkg.manifest.version,
      integrity: sha256(readFileSync(pkg.file)),
      manifestIntegrity: sha256(readFileSync(join(dir, 'romeo-package.json')))
    }
  }
  const target = lockPath(root)
  const temporary = target + '.tmp-' + process.pid
  writeFileSync(temporary, JSON.stringify({ lockVersion: 2, packages }, null, 2) + '\n')
  renameSync(temporary, target)
}

function projectRoot(start) {
  let dir = resolve(start)
  while (true) {
    if (existsSync(join(dir, 'romeo.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return resolve(start)
    dir = parent
  }
}


export function loadProject(entryFile, { sourceOverride } = {}) {
  const entry = resolve(entryFile)
  const root = projectRoot(dirname(entry))
  const manifestFile = join(root, 'romeo.json')
  const manifest = existsSync(manifestFile) ? readJson(manifestFile) : { dependencies: {} }
  const dependencies = manifest.dependencies ?? {}
  const lock = readLock(root)
  const visited = new Set()
  const active = new Set()
  const units = []
  function visit(file) {
    if (visited.has(file)) return
    if (active.has(file)) throw new Error('Circular Romeo package import: ' + file)
    active.add(file)
    const source = file === entry && sourceOverride !== undefined ? sourceOverride : readFileSync(file, 'utf8')
    const lines = source.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const match = usePattern.exec(lines[i].trimEnd())
      if (!match) continue
      const name = match[1]
      const dir = Object.hasOwn(dependencies, name) ? resolve(root, dependencies[name]) : join(bundled, name)
      if (!existsSync(join(dir, 'romeo-package.json'))) {
        throw new Error(file + ':' + (i + 1) + ': package not found: ' + name)
      }
      const pkg = readPackage(dir)
      if (pkg.manifest.name !== name) throw new Error('Package name does not match dependency: ' + name)
      if (active.has(pkg.file)) throw new Error('Circular Romeo package import: ' + pkg.file)
      if (lock && (lock.lockVersion >= 2 || Object.hasOwn(dependencies, name))) {
        const pinned = lock.packages[name]
        if (!pinned) throw new Error('Package is not pinned in romeo.lock: ' + name + ' (run romeo pkg lock)')
        const manifestIntegrity = sha256(readFileSync(join(dir, 'romeo-package.json')))
        if (pinned.version !== pkg.manifest.version || pinned.integrity !== sha256(readFileSync(pkg.file)) ||
            (pinned.manifestIntegrity && pinned.manifestIntegrity !== manifestIntegrity)) {
          throw new Error('Package integrity check failed for ' + name + '@' + pkg.manifest.version)
        }
      }
      visit(pkg.file)
      lines[i] = '// import ' + name
    }
    active.delete(file)
    visited.add(file)
    units.push({ file, source: lines.join('\n') })
  }
  visit(entry)
  return { root, units }
}

// Parse units independently, then assign virtual line numbers for the existing checker.
function shiftLines(value, offset, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (typeof value.line === 'number' && value.line > 0) value.line += offset
  for (const child of Object.values(value)) shiftLines(child, offset, seen)
}

export function compileProject(entryFile, { checkOnly = false, sourceOverride } = {}) {
  const { units } = loadProject(entryFile, { sourceOverride })
  const ranges = []
  const program = { kind: 'program', consts: [], fns: [], structs: [], enums: [], traits: [], impls: [] }
  let offset = 0
  function localize(errors) {
    for (const error of errors) {
      const range = ranges.find(r => error.line > r.start && error.line <= r.end)
      if (range) {
        error.line -= range.start
        error.file = range.file
      }
    }
    return { ok: false, ...(checkOnly ? {} : { wasm: null }), errors }
  }
  for (const unit of units) {
    const length = unit.source.split('\n').length
    ranges.push({ start: offset, end: offset + length, file: unit.file })
    const parsed = parseStage(unit.source)
    if (parsed.errors.length) {
      for (const error of parsed.errors) if (error.line > 0) error.line += offset
      return localize(parsed.errors)
    }
    shiftLines(parsed.ast, offset)
    for (const key of ['consts', 'fns', 'structs', 'enums', 'traits', 'impls']) program[key].push(...parsed.ast[key])
    offset += length + 1
  }
  const checked = checkStage(program)
  if (checked.errors.length) return localize(checked.errors)
  if (checkOnly) return { ok: true, errors: [] }
  return { ok: true, wasm: emitStage(program, checked.instances), errors: [] }
}


export function addPackage(spec, projectDir) {
  const dir = resolve(projectDir)
  const candidate = existsSync(resolve(spec, 'romeo-package.json')) ? resolve(spec) : join(bundled, spec)
  const pkg = readPackage(candidate)
  const manifestFile = join(dir, 'romeo.json')
  mkdirSync(dir, { recursive: true })
  const manifest = existsSync(manifestFile) ? readJson(manifestFile) : { name: basename(dir), dependencies: {} }
  manifest.dependencies ??= {}
  if (Object.hasOwn(manifest.dependencies, pkg.manifest.name)) throw new Error('Dependency already installed: ' + pkg.manifest.name)
  const relative = '.romeo/packages/' + pkg.manifest.name
  const destination = join(dir, relative)
  if (existsSync(destination)) throw new Error('Package directory already exists: ' + destination)
  mkdirSync(destination, { recursive: true })
  copyFileSync(pkg.file, join(destination, 'src.romeo'))
  writeFileSync(join(destination, 'romeo-package.json'), JSON.stringify({ ...pkg.manifest, entry: 'src.romeo' }, null, 2) + '\n')
  manifest.dependencies[pkg.manifest.name] = './' + relative
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  writeLock(dir, manifest)
  return pkg.manifest
}

export function lockPackages(projectDir) {
  const root = resolve(projectDir)
  const manifestFile = join(root, 'romeo.json')
  if (!existsSync(manifestFile)) throw new Error('No romeo.json found in ' + root)
  writeLock(root, readJson(manifestFile))
  return lockPath(root)
}

function packageAt(root, manifest, name) {
  const dir = Object.hasOwn(manifest.dependencies ?? {}, name) ? resolve(root, manifest.dependencies[name]) : join(bundled, name)
  if (!existsSync(join(dir, 'romeo-package.json'))) return null
  const pkg = readPackage(dir)
  return {
    version: pkg.manifest.version,
    integrity: sha256(readFileSync(pkg.file)),
    manifestIntegrity: sha256(readFileSync(join(dir, 'romeo-package.json')))
  }
}

/** Compare all lock entries against their currently resolved package bytes. */
export function packageStatus(projectDir) {
  const root = resolve(projectDir)
  const manifestFile = join(root, 'romeo.json')
  if (!existsSync(manifestFile)) throw new Error('No romeo.json found in ' + root)
  const manifest = readJson(manifestFile)
  const lock = readLock(root)
  if (!lock) return { locked: false, changes: [{ kind: 'unlocked', message: 'No romeo.lock; run romeo pkg lock to pin packages.' }] }
  const names = new Set([...Object.keys(lock.packages), ...Object.keys(manifest.dependencies ?? {})])
  if (lock.lockVersion >= 2) for (const pkg of listPackages()) names.add(pkg.name)
  const changes = []
  for (const name of [...names].sort()) {
    const pinned = lock.packages[name]
    const current = packageAt(root, manifest, name)
    if (!pinned) changes.push({ kind: 'unpinned', name, current })
    else if (!current) changes.push({ kind: 'missing', name, pinned })
    else if (pinned.version !== current.version || pinned.integrity !== current.integrity ||
             (pinned.manifestIntegrity && pinned.manifestIntegrity !== current.manifestIntegrity)) {
      changes.push({ kind: 'changed', name, pinned, current })
    }
  }
  return { locked: true, lockVersion: lock.lockVersion, changes }
}

/** Replace one installed project package with a local or bundled package source. */
export function updatePackage(spec, projectDir) {
  const root = resolve(projectDir)
  const manifestFile = join(root, 'romeo.json')
  if (!existsSync(manifestFile)) throw new Error('No romeo.json found in ' + root)
  const manifest = readJson(manifestFile)
  const candidate = existsSync(resolve(spec, 'romeo-package.json')) ? resolve(spec) : join(bundled, spec)
  const pkg = readPackage(candidate)
  const name = pkg.manifest.name
  if (!Object.hasOwn(manifest.dependencies ?? {}, name)) throw new Error('Package is not installed in this project: ' + name)
  const destination = resolve(root, manifest.dependencies[name])
  const before = packageAt(root, manifest, name)
  const stage = destination + '.update-' + process.pid
  const backup = destination + '.previous-' + process.pid
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  copyFileSync(pkg.file, join(stage, 'src.romeo'))
  writeFileSync(join(stage, 'romeo-package.json'), JSON.stringify({ ...pkg.manifest, entry: 'src.romeo' }, null, 2) + '\n')
  try {
    renameSync(destination, backup)
    renameSync(stage, destination)
    rmSync(backup, { recursive: true, force: true })
  } catch (error) {
    if (existsSync(backup) && !existsSync(destination)) renameSync(backup, destination)
    rmSync(stage, { recursive: true, force: true })
    throw error
  }
  writeLock(root, manifest)
  return { name, before, after: packageAt(root, manifest, name) }
}
