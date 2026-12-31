import { createProcessHost } from '../../src/native-host.js'
const command = process.env.ROMEO_NATIVE
if (!command) throw new Error('Set ROMEO_NATIVE to the compiled distance executable path')
const args = JSON.parse(process.env.ROMEO_NATIVE_ARGS ?? '[]')
if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) {
  throw new Error('ROMEO_NATIVE_ARGS must be a JSON string array')
}
export default createProcessHost({ distance: { command, args } })
