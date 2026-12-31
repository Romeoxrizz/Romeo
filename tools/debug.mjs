// Build Romeo with source locations and start a GDB session.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { emitC, emitProjectC } from '../src/native-c.js'
import { hasUses } from '../src/project.js'

const args = process.argv.slice(2)
if (!args.length || args.includes('--help')) {
  console.log('Usage: node tools/debug.mjs FILE [--line N] [--batch]')
  process.exit(args.includes('--help') ? 0 : 1)
}
const file = resolve(args[0])
let line, batch = false
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--batch') batch = true
  else if (args[i] === '--line') {
    line = Number(args[++i])
    if (!Number.isInteger(line) || line < 1) throw new Error('Expected a positive line number')
  } else throw new Error('Unknown option: ' + args[i])
}
const dir = mkdtempSync(join(tmpdir(), 'romeo-debug-'))
try {
  const source = readFileSync(file, 'utf8')
  const c = hasUses(source) ? emitProjectC(file, { sourceOverride: source, debug: true }) : emitC(source, { sourceFile: file })
  const input = join(dir, 'program.c'), binary = join(dir, process.platform === 'win32' ? 'program.exe' : 'program')
  writeFileSync(input, c)
  const cc = spawnSync(process.env.CC || 'cc', ['-std=c11', '-g', '-O0', input, '-lm', '-o', binary], { stdio: 'inherit' })
  if (cc.error || cc.status !== 0) throw new Error(cc.error?.message ?? 'C compilation failed')
  const location = line ? "'" + file.replaceAll("'", "\\'") + "':" + line : 'rf_main'
  const commands = ['-ex', 'set debuginfod enabled off', '-ex', 'set disable-randomization off',
    '-ex', 'break ' + location, '-ex', 'run']
  if (batch) commands.push('-ex', 'bt', '-ex', 'info locals', '-ex', 'disable 1', '-ex', 'continue')
  const result = spawnSync(process.env.ROMEO_GDB || 'gdb',
    ['-nx', '-q', ...(batch ? ['--batch'] : []), ...commands, '--args', binary], { stdio: 'inherit' })
  if (result.error) throw new Error('GDB could not start: ' + result.error.message)
  process.exitCode = result.status ?? 1
} catch (error) {
  console.error('romeo debug: ' + error.message)
  process.exitCode = 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
