import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync, readFileSync } from 'node:fs'
import { compileProject } from '../../src/project.js'
import { buildWeb } from '../../src/tooling.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const result = compileProject(join(here, 'orbit.romeo'))
if (!result.ok) throw new Error(result.errors.map(e => e.message).join('\n'))
const out = buildWeb(result.wasm, resolve(process.argv[2] ?? 'orbital-last-light'))
writeFileSync(join(out, 'index.html'), readFileSync(join(here, 'orbit.html')))
console.log('ORBITAL: LAST LIGHT built in ' + out + '. Serve it over HTTP to play.')
