import { fuzzCompiler } from '../src/fuzz-compiler.js'

const args = process.argv.slice(2)
let seed = 1, cases = 1000
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--seed') seed = Number(args[++i])
  else if (args[i] === '--cases') cases = Number(args[++i])
  else throw new Error(`unknown argument: ${args[i]}`)
}
process.stdout.write(JSON.stringify(fuzzCompiler({ seed, cases }), null, 2) + '\n')
