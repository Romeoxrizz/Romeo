import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, mkdtempSync,
  copyFileSync, rmSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { emitKernelC } from './kernel-c.js'

const templates = fileURLToPath(new URL('../templates/kernel-x86/', import.meta.url))
function run(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' })
  if (r.error || r.status !== 0)
    throw new Error(command + ': ' + (r.error?.message || r.stderr || 'exit ' + r.status))
}
export function buildKernel(file, output, { iso = false, arch = 'i386' } = {}) {
  if (!['i386', 'x86_64'].includes(arch)) throw new Error('Kernel architecture must be i386 or x86_64')
  const wide = arch === 'x86_64'
  const code = emitKernelC(readFileSync(file, 'utf8'))
  const out = resolve(output ?? basename(file).replace(/\.romeo$/, '') + '-kernel')
  if (existsSync(out) && readdirSync(out).length) throw new Error('Output directory must be empty: ' + out)
  const temp = mkdtempSync(join(tmpdir(), 'romeo-kernel-'))
  try {
    writeFileSync(join(temp, 'kernel.c'), code)
    for (const [source, name] of [
      ['runtime.c', 'runtime.c'], ['services.c', 'services.c'], ['gfx.c', 'gfx.c'],
      ['font8x8_basic.h', 'font8x8_basic.h'],
      [wide ? 'start64.S' : 'start.S', 'start.S'],
      [wide ? 'linker64.ld' : 'linker.ld', 'linker.ld'],
      [wide ? 'grub64.cfg' : 'grub.cfg', 'grub.cfg']])
      copyFileSync(join(templates, source), join(temp, name))
    const clang = process.env.ROMEO_KERNEL_CC || 'clang'
    const ld = process.env.ROMEO_KERNEL_LD || 'ld'
    const flags = ['--target=' + (wide ? 'x86_64' : 'i386') + '-unknown-none-elf',
      '-ffreestanding', '-O2', '-mno-sse', '-mno-mmx', '-msoft-float',
      ...(wide ? ['-mno-red-zone', '-DROMEO_X64=1'] : []), '-c']
    for (const name of ['kernel.c', 'runtime.c', 'services.c', 'gfx.c', 'start.S'])
      run(clang, [...flags, name, '-o', name.split('.')[0] + '.o'], temp)
    run(ld, ['-m', wide ? 'elf_x86_64' : 'elf_i386', '-z', 'max-page-size=0x1000',
      '-T', 'linker.ld', '-o', 'kernel.elf', 'start.o', 'kernel.o', 'runtime.o', 'services.o', 'gfx.o'], temp)
    if (iso) {
      mkdirSync(join(temp, 'iso/boot/grub'), { recursive: true })
      copyFileSync(join(temp, 'kernel.elf'), join(temp, 'iso/boot/kernel.elf'))
      copyFileSync(join(temp, 'grub.cfg'), join(temp, 'iso/boot/grub/grub.cfg'))
      run('grub-mkrescue', ['-o', 'romeo-os.iso', 'iso'], temp)
    }
    mkdirSync(out, { recursive: true })
    for (const name of ['kernel.c', 'runtime.c', 'services.c', 'gfx.c', 'font8x8_basic.h', 'start.S', 'linker.ld', 'grub.cfg', 'kernel.elf',
      ...(iso ? ['romeo-os.iso'] : [])]) copyFileSync(join(temp, name), join(out, name))
    return out
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
