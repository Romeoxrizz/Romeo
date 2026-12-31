import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { emitKernelC } from '../src/kernel-c.js'

test('kernel backend emits freestanding serial console calls', () => {
  const source = readFileSync(new URL('../examples/romeo_os.romeo', import.meta.url), 'utf8')
  const c = emitKernelC(source)
  assert.match(c, /rf_main\(void\)/)
  assert.match(c, /k_read_key\(\)/)
  assert.match(c, /k_write_char/)
  assert.match(c, /rf_gcd/)
  assert.doesNotMatch(c, /#include|printf|malloc/)
})
test('kernel backend rejects unsupported types and entry points', () => {
  assert.throws(() => emitKernelC('fn main() -> f64 { 1.0 }'), /main/)
  assert.throws(() => emitKernelC('fn main() -> i32 { let x = 1.5 return 0 }'), /Kernel target/)
  assert.throws(() => emitKernelC('fn main() -> i32 { let x = [1, 2] return 0 }'), /Kernel target/)
})
