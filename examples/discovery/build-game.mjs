import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compileProject } from '../../src/project.js'
import { buildWeb } from '../../src/tooling.js'
import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('.', import.meta.url))
const result = compileProject(join(here, 'game.romeo'))
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const out = buildWeb(result.wasm, resolve(process.argv[2] ?? 'romeo-game'))
writeFileSync(join(out, 'index.html'), readFileSync(join(here, 'game.html')))
console.log('Game generated in ' + out + '. Serve this directory over HTTP.')
