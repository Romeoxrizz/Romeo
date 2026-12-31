// Arguments for GCC/Clang-compatible native builds. Cross compilation requires
// a compiler and sysroot that provide the target's C runtime.
export function nativeCompilerArgs({ input, output, debug = false, target, sysroot }) {
  if (target !== undefined && !/^[A-Za-z0-9_]+(?:-[A-Za-z0-9_.]+)+$/.test(target))
    throw new Error('Invalid native target triple')
  if (sysroot !== undefined && (!sysroot || sysroot.includes('\0')))
    throw new Error('Invalid native sysroot')
  return ['-std=c11', ...(debug ? ['-g', '-O0'] : ['-O3']),
    ...(target ? ['--target=' + target] : []), ...(sysroot ? ['--sysroot=' + sysroot] : []),
    '-o', output, input, '-lm']
}
