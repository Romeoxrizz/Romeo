// Keep version queries cheap for editors and scripts.
import { VERSION } from './version.js'

const args = process.argv.slice(2)
if (['version', '--version'].includes(args[0]) && !args.includes('-h') && !args.includes('--help')) {
  process.stdout.write(args.includes('--json')
    ? JSON.stringify({ ok: true, version: VERSION }) + '\n'
    : 'romeo ' + VERSION + '\n')
} else {
  await import('./cli-main.js')
}
