import { publishPackage, registryIndex, serveRegistry, installVersion, exportRegistry } from '../src/registry.js'
const [command, value, ...args] = process.argv.slice(2)
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] }
try {
  if (command === 'publish' && value && option('--registry')) {
    console.log(JSON.stringify(publishPackage(value, option('--registry')), null, 2))
  } else if (command === 'list' && value) {
    console.log(JSON.stringify(registryIndex(value), null, 2))
  } else if (command === 'export' && value && option('--out')) {
    console.log('Exported ' + exportRegistry(value, option('--out')) + ' packages')
  } else if (command === 'serve' && value) {
    const server = serveRegistry(value, Number(option('--port') ?? 8083), option('--listen') ?? '127.0.0.1')
    server.on('listening', () => console.log('Registry listening on ' + JSON.stringify(server.address())))
  } else if (command === 'add' && value && option('--registry') && option('--project')) {
    console.log(JSON.stringify(await installVersion(value, option('--registry'), option('--project')), null, 2))
  } else throw new Error('Usage: registry.mjs publish PATH --registry DIR | list DIR | export DIR --out DIR | serve DIR [--port N] [--listen ADDRESS] | add NAME@VERSION --registry DIR_OR_URL --project DIR')
} catch (error) { console.error(error.message); process.exitCode = 1 }
