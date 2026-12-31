// Romeo command line: romeo run|build|check <file.romeo> [--json]
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { basename, resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { VERSION } from './version.js'

// Exit quietly when a downstream pipe (for example `romeo run x.romeo | head`) closes early.
process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0)
  throw e
})

const USAGE = `romeo ${VERSION} — a small, safe-by-default language that compiles to WebAssembly

usage: romeo <command> <file.romeo> [options]

  romeo run <file> [--fn NAME]   compile and run main (or the named function)
  romeo interpret <file> [--fn NAME] [--args JSON]   run with the checked-AST reference interpreter
  romeo build <file> [-o OUT]    compile to OUT (default: <file>.wasm)
  romeo check <file>             parse, type-check and effect-check only
  romeo app <file> --target web|mobile|desktop|android|ios|native-android|native-ios [-o DIR]   generate an app
  romeo discover [QUERY] [--json]  list application starters
  romeo init DIR                 create a starter project
  romeo ai new DIR               create an AI training project
  romeo agent context [TOPIC] [DIR] print JSON guidance or project-aware context
  romeo agent map [DIR] [--max-tokens N] [--max-files N] compact source/API map for agents
  romeo agent guide [TOPIC]     list or read a focused local language guide
  romeo agent verify FILE       compile and run tests in one JSON report
  romeo agent inspect FILE      list source symbols in JSON
  romeo agent install DIR       add Romeo agent instructions to a project
  romeo test <file>               run test_ functions
  romeo test <file> --seed N --cases N   run generated prop_ tests
  romeo bench <file> --fn NAME    benchmark a pure function
  romeo derive-json <file> [-o OUT]   generate scalar struct JSON codecs
  romeo derive-eq <file> [-o OUT]     generate scalar struct equality helpers
  romeo derive-default <file> [-o OUT] generate scalar struct default constructors
  romeo derive-schema <file> [-o OUT] generate JSON Schema functions
  romeo check <file> --incremental   reuse successful checks
  romeo web <file> -o DIR         generate a JavaScript module
  romeo kernel <file> [-o DIR] [--target iso] [--arch i386|x86_64]   build a freestanding kernel
  romeo native <file> [-o OUT] [--emit-c] [--debug] [--target TRIPLE] [--sysroot DIR]   compile through C
  romeo pkg list                 list bundled packages
  romeo pkg add NAME_OR_DIR --project DIR   install a local package
  romeo pkg status [--project DIR] [--json]  show lock drift and unpinned packages
  romeo pkg update NAME_OR_DIR --project DIR replace one installed package and refresh lock
  romeo pkg lock [--project DIR]  pin bundled and installed package bytes
  romeo version                  print the compiler version

options: --fn NAME, --host FILE, --python, --python-bin PATH (run/test), -o OUT, --json, -h/--help`

let jsonMode = false

function fail(message) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify({ ok: false, error: { kind: 'usage', message } }) + '\n')
  } else {
    process.stderr.write(`romeo: ${message}\n`)
  }
  process.exit(1)
}

function errorJson(errors) {
  // Structured fields are additive: line/col/message stay identical to 0.5.0.
  return errors.map((e) => diagnosticRecord(e))
}

// Load compiler components only for commands that use them.
let emitC, emitProjectC, buildApp, validateAppSource, hasUses, compileProject, listPackages, addPackage, lockPackages, packageStatus, updatePackage
let initProject, initAiProject, runTests, buildWeb, compile, checkSource, run, formatErrors, interpretSource
let diagnosticRecord, discoverApplications, createPythonHost, runProperties, checkIncremental, agentGuide
let benchmark, deriveJson, deriveEq, deriveDefault, deriveSchema, agentContext, mapProject, inspectAgentFile, verifyAgentFile, installAgentFiles, buildKernel

async function loadCommandModules(args) {
  const cmd = args[0]
  if (args.length === 0 || args.includes('-h') || args.includes('--help') ||
      ['version', '--version'].includes(cmd)) return
  if (cmd === 'agent') {
    if (args[1] === 'install') ({ installAgentFiles } = await import('./agent-files.js'))
    else if (args[1] === 'context') { ({ agentContext } = await import('./agent-context.js')) }
    else if (args[1] === 'guide') ({ agentGuide } = await import('./agent-guide.js'))
    else if (args[1] === 'map') ({ mapProject } = await import('./project-map.js'))
    else ({ inspectAgentFile, verifyAgentFile } = await import('./agent.js'))
    return
  }
  if (cmd === 'kernel') { ({ buildKernel } = await import('./kernel-build.js')); return }
  if (cmd === 'discover') { ({ discoverApplications } = await import('./discovery.js')); return }
  if (cmd === 'init' || cmd === 'ai') {
    ;({ initProject, initAiProject } = await import('./tooling.js')); return
  }
  if (cmd === 'pkg') { ({ listPackages, addPackage, lockPackages, packageStatus, updatePackage } = await import('./project.js')); return }
  if (!['run', 'interpret', 'build', 'check', 'app', 'test', 'bench', 'derive-json', 'derive-eq', 'derive-default', 'derive-schema', 'web', 'native'].includes(cmd)) return
  ;({ hasUses, compileProject } = await import('./project.js'))
  if (cmd === 'native') { ({ emitC, emitProjectC } = await import('./native-c.js')); return }
  if (cmd === 'derive-json') { ({ deriveJson } = await import('./derive-json.js')); return }
  if (cmd === 'derive-eq') { ({ deriveEq } = await import('./derive-eq.js')); return }
  if (cmd === 'derive-default') { ({ deriveDefault } = await import('./derive-default.js')); return }
  if (cmd === 'derive-schema') { ({ deriveSchema } = await import('./derive-schema.js')); return }
  ;({ compile, checkSource } = await import('./pipeline.js'))
  ;({ run, formatErrors } = await import('./runner.js'))
  if (cmd === 'interpret') ({ interpret: interpretSource } = await import('./interpreter.js'))
  if (args.includes('--json')) ({ diagnosticRecord } = await import('./diag.js'))
  if (args.includes('--incremental')) ({ checkIncremental } = await import('./incremental.js'))
  if (cmd === 'test') {
    ;({ runTests } = await import('./tooling.js'))
    ;({ runProperties } = await import('./property-testing.js'))
  }
  if (cmd === 'bench') ({ benchmark } = await import('./benchmark.js'))
  if (cmd === 'web') ({ buildWeb } = await import('./tooling.js'))
  if (cmd === 'app') ({ buildApp, validateAppSource } = await import('./app-builder.js'))
  if (args.includes('--python') || args.includes('--python-bin')) {
    ;({ createPythonHost } = await import('./python-host.js'))
  }
}

async function main(argv) {
  const args = argv.slice(2)
  await loadCommandModules(args)
  if (args[0] === 'agent' && !args.includes('--help') && !args.includes('-h')) {
    try {
      const [, action, value, ...rest] = args
      const options = rest.filter(a => a !== '--json')
      let report
      if (action === 'context') {
        const topic = value && !value.startsWith('-') ? value : undefined
        if (topic === 'project' && options.length <= 1) report = agentContext('project', options[0] ?? process.cwd())
        else if (!options.length) report = agentContext(topic)
        else throw new Error('usage: romeo agent context [syntax|ai|testing|packages] | agent context project [DIR]')
      }
      else if (action === 'guide' && options.length === 0) report = agentGuide(value && !value.startsWith('-') ? value : undefined)
      else if (action === 'map') {
        let directory = process.cwd(), maxTokens = 6000, maxFiles = 500
        let i = value && !value.startsWith('-') ? (directory = value, 3) : 2
        while (i < args.length) {
          if (args[i] === '--json') { i++; continue }
          if (args[i] === '--max-tokens') maxTokens = Number(args[++i])
          else if (args[i] === '--max-files') maxFiles = Number(args[++i])
          else throw new Error('usage: romeo agent map [DIR] [--max-tokens N] [--max-files N]')
          i++
        }
        report = mapProject(directory, { maxTokens, maxFiles })
      }
      else if (action === 'install' && value && options.length === 0) report = installAgentFiles(value)
      else if (action === 'inspect' && value && options.length === 0) report = inspectAgentFile(value)
      else if (action === 'verify' && value && !value.startsWith('-')) {
        let seed = 1, cases = 100
        for (let i = 0; i < options.length; i += 2) {
          if (options[i] === '--seed' && options[i + 1] !== undefined) seed = Number(options[i + 1])
          else if (options[i] === '--cases' && options[i + 1] !== undefined) cases = Number(options[i + 1])
          else throw new Error('Expected --seed N or --cases N')
        }
        report = await verifyAgentFile(value, { seed, cases })
      } else throw new Error('usage: romeo agent context [TOPIC] [DIR] | guide [TOPIC] | map [DIR] [--max-tokens N] | inspect FILE | verify FILE [--seed N --cases N] | install DIR')
      process.stdout.write(JSON.stringify(report) + '\n')
      if (report.ok === false) process.exitCode = 1
    } catch (error) {
      process.stdout.write(JSON.stringify({ ok: false, error: { message: error.message } }) + '\n')
      process.exitCode = 1
    }
    return
  }
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    process.stdout.write(USAGE + '\n')
    return
  }
  if (args[0] === 'version' || args[0] === '--version') {
    if (args.includes('--json')) process.stdout.write(JSON.stringify({ ok: true, version: VERSION }) + '\n')
    else process.stdout.write(`romeo ${VERSION}\n`)
    return
  }

  if (args[0] === 'discover') {
    const query = args.slice(1).filter(a => a !== '--json').join(' ')
    const items = discoverApplications(query)
    if (args.includes('--json')) process.stdout.write(JSON.stringify({ ok: true, applications: items }, null, 2) + '\n')
    else for (const item of items) {
      process.stdout.write(item.name + ' [' + item.status + ']\n  ' + item.detail + '\n' +
        (item.command ? '  ' + item.command + '\n' : ''))
    }
    return
  }

  if (args[0] === 'init') {
    if (args.length !== 2) fail('usage: romeo init DIR')
    try { process.stdout.write('ok: created ' + initProject(args[1]) + '\n') }
    catch (error) { fail(error.message) }
    return
  }

  if (args[0] === 'ai') {
    if (args[1] !== 'new' || !args[2] || args.length !== 3) fail('usage: romeo ai new DIR')
    try { process.stdout.write('ok: created ' + initAiProject(args[2]) + '\n') }
    catch (error) { fail(error.message) }
    return
  }

  if (args[0] === 'pkg') {
    if (args[1] === 'search' && args[2]) {
      const query = args.slice(2).join(' ').toLowerCase()
      const matches = listPackages().filter(p => (p.name + ' ' + (p.description ?? '')).toLowerCase().includes(query))
      process.stdout.write(matches.map(p => p.name + '@' + p.version + '  ' + (p.description ?? '')).join('\n') + (matches.length ? '\n' : ''))
      return
    }
    if (args[1] === 'info' && args[2]) {
      const pkg = listPackages().find(p => p.name === args[2])
      if (!pkg) fail('package not found: ' + args[2])
      process.stdout.write(JSON.stringify(pkg, null, 2) + '\n')
      return
    }
    if (args[1] === 'list') {
      process.stdout.write(listPackages().map(p => p.name + '@' + p.version).join('\n') + '\n')
      return
    }
    if (args[1] === 'add' && args[2] && (args.length === 3 || (args.length === 5 && args[3] === '--project'))) {
      try {
        const pkg = addPackage(args[2], args[4] ?? process.cwd())
        process.stdout.write('ok: installed ' + pkg.name + '@' + pkg.version + '\n')
      } catch (error) { fail(error.message) }
      return
    }
    if (args[1] === 'lock' && (args.length === 2 || (args.length === 4 && args[2] === '--project'))) {
      try {
        process.stdout.write('ok: wrote ' + lockPackages(args[3] ?? process.cwd()) + '\n')
      } catch (error) { fail(error.message) }
      return
    }
    if (args[1] === 'status') {
      const projectAt = args.indexOf('--project')
      if (projectAt >= 0 && !args[projectAt + 1]) fail('--project requires a directory')
      try {
        const report = packageStatus(projectAt >= 0 ? args[projectAt + 1] : process.cwd())
        if (args.includes('--json')) process.stdout.write(JSON.stringify(report, null, 2) + '\n')
        else if (!report.locked) process.stdout.write(report.changes[0].message + '\n')
        else if (!report.changes.length) process.stdout.write('ok: all package sources and manifests match romeo.lock\n')
        else for (const change of report.changes) {
          const before = change.pinned?.version ?? '(not pinned)'
          const after = change.current?.version ?? '(missing)'
          process.stdout.write(`${change.kind}: ${change.name ?? ''} ${before} -> ${after}\n`)
        }
      } catch (error) { fail(error.message) }
      return
    }
    if (args[1] === 'update' && args[2] && (args.length === 3 || (args.length === 5 && args[3] === '--project'))) {
      try {
        const change = updatePackage(args[2], args[4] ?? process.cwd())
        process.stdout.write(`updated ${change.name}: ${change.before.version} -> ${change.after.version}\n`)
        process.stdout.write(`source ${change.before.integrity} -> ${change.after.integrity}\n`)
        process.stdout.write('ok: refreshed romeo.lock\n')
      } catch (error) { fail(error.message) }
      return
    }
    fail('usage: romeo pkg list | add NAME_OR_DIR [--project DIR] | update NAME_OR_DIR --project DIR | status [--project DIR] [--json] | lock [--project DIR]')
  }

  const command = args[0]
  let file = null
  let out = null
  let entry = 'main'
  let target = 'web'
  let targetProvided = false, sysroot
  let arch = 'i386'
  let hostFile = null
  let interpreterArgs = []
  let pythonEnabled = false
  let pythonBin
  let emitCOnly = false
  let nativeDebug = false
  let incremental = false, seed = 1, cases = 100, replay
let verifyReproducible = false
  let iterations = 10000, warmup = 100, samples = 5
  for (let i = 1; i < args.length; i++) {
    const a = args[i]
    if (a === '--json') jsonMode = true
    else if (a === '-o') out = args[++i]
    else if (a === '--fn') entry = args[++i]
    else if (a === '--args') {
      try { interpreterArgs = JSON.parse(args[++i]); if (!Array.isArray(interpreterArgs)) throw new Error() }
      catch { fail('--args requires a JSON array') }
    }
    else if (a === '--target') { target = args[++i]; targetProvided = true }
    else if (a === '--sysroot') sysroot = args[++i]
    else if (a === '--arch') arch = args[++i]
    else if (a === '--host') hostFile = args[++i]
    else if (a === '--python') pythonEnabled = true
    else if (a === '--python-bin') { pythonBin = args[++i]; pythonEnabled = true }
    else if (a === '--emit-c') emitCOnly = true
    else if (a === '--debug') nativeDebug = true
    else if (a === '--incremental') incremental = true
    else if (a === '--verify-reproducible') verifyReproducible = true
    else if (a === '--seed') seed = Number(args[++i])
    else if (a === '--cases') cases = Number(args[++i])
    else if (a === '--replay') {
      try { replay = JSON.parse(args[++i]) } catch { fail('--replay requires a JSON object') }
    }
    else if (a === '--iterations') iterations = Number(args[++i])
    else if (a === '--warmup') warmup = Number(args[++i])
    else if (a === '--samples') samples = Number(args[++i])
    else if (a.startsWith('-')) fail(`unknown option '${a}'`)
    else if (file === null) file = a
    else fail(`unexpected argument '${a}'`)
  }
  if (!file) fail('missing input file (try --help)')
  if (!['run', 'interpret', 'build', 'check', 'app', 'test', 'bench', 'derive-json', 'derive-eq', 'derive-default', 'derive-schema', 'web', 'native', 'kernel'].includes(command)) fail(`unknown command '${command}' (try --help)`)
  if (incremental && command !== 'check') fail('--incremental is for check')
  if (verifyReproducible && command !== 'build') fail('--verify-reproducible is for build')

  let source
  try {
    source = readFileSync(file, 'utf8')
  } catch (e) {
    fail(`cannot read '${file}': ${e.code || e.message}`)
  }

  if (command === 'kernel') {
    try {
      if (!['web', 'iso', 'elf'].includes(target)) throw new Error('Kernel target must be elf or iso')
      const dir = buildKernel(file, out, { iso: target === 'iso', arch })
      process.stdout.write(jsonMode ? JSON.stringify({ ok: true, out: dir }) + '\n' : 'ok: built kernel in ' + dir + '\n')
    } catch (error) { fail(error.message) }
    return
  }

  if (['derive-json', 'derive-eq', 'derive-default', 'derive-schema'].includes(command)) {
    try {
      const generated = ({
        'derive-json': deriveJson, 'derive-eq': deriveEq,
        'derive-default': deriveDefault, 'derive-schema': deriveSchema
      })[command](source)
      if (out) {
        writeFileSync(out, generated, { flag: 'wx' })
        process.stdout.write('ok: generated ' + out + '\n')
      } else process.stdout.write(generated)
    } catch (error) { fail(error.message) }
    return
  }

  if (command === 'native') {
    let temp
    try {
      const { nativeCompilerArgs } = await import('./native-build.js')
      const nativeTarget = targetProvided ? target : undefined
      if (targetProvided && !nativeTarget) throw new Error('--target requires a target triple')
      if (sysroot === undefined && args.includes('--sysroot')) throw new Error('--sysroot requires a directory')
      nativeCompilerArgs({ input: '', output: '', target: nativeTarget, sysroot })
      const c = hasUses(source)
        ? emitProjectC(file, { sourceOverride: source, debug: nativeDebug })
        : emitC(source, { sourceFile: nativeDebug ? resolve(file) : undefined })
      if (emitCOnly) {
        if (out) writeFileSync(out, c)
        else process.stdout.write(c)
      } else {
        temp = mkdtempSync(join(tmpdir(), 'romeo-native-'))
        const input = join(temp, 'program.c')
        writeFileSync(input, c)
        const windows = nativeTarget ? /windows|mingw/i.test(nativeTarget) : process.platform === 'win32'
        const output = resolve(out ?? basename(file).replace(/\.romeo$/, '') + (windows ? '.exe' : ''))
        const compilerArgs = nativeCompilerArgs({ input, output, debug: nativeDebug, target: nativeTarget, sysroot })
        execFileSync(process.env.CC ?? 'cc', compilerArgs, { stdio: 'inherit' })
        process.stdout.write('ok: built ' + output + '\n')
      }
    } catch (error) {
      // Clean up before fail(), which exits the process.
      if (temp) rmSync(temp, { recursive: true, force: true })
      fail(error.message)
    } finally {
      if (temp) rmSync(temp, { recursive: true, force: true })
    }
    return
  }

  if (command === 'interpret') {
    let host = pythonEnabled ? createPythonHost({ python: pythonBin }) : {}
    if (hostFile) {
      try {
        const module = await import(pathToFileURL(resolve(hostFile)).href)
        const extra = module.default ?? module.host
        if (!extra || typeof extra !== 'object') throw new Error('Host module must export a default function map')
        host = { ...host, ...extra }
      } catch (error) { fail(error.message) }
    }
    const output = []
    try {
      const result = interpretSource(source, { fn: entry, args: interpreterArgs, host, print: value => output.push(String(value)) })
      if (jsonMode) process.stdout.write(JSON.stringify({ ok: true, command, file, entry, output, value: result.value }) + '\n')
      else {
        for (const value of output) process.stdout.write(value + '\n')
        if (result.value !== undefined) process.stdout.write(JSON.stringify(result.value) + '\n')
      }
    } catch (error) {
      if (jsonMode) process.stdout.write(JSON.stringify({ ok: false, command, file, entry, output,
        error: { kind: error.name === 'RomeoError' ? 'diagnostic' : 'runtime', code: error.code, message: error.message,
          line: error.line, col: error.col, stackFrames: error.stackFrames } }) + '\n')
      else process.stderr.write((error.toString?.() ?? error.message) + '\n')
      process.exitCode = 1
    }
    return
  }

  let result
  try {
    result = incremental ? checkIncremental(file, source) : hasUses(source)
      ? compileProject(file, { checkOnly: command === 'check', sourceOverride: source })
      : command === 'check' ? checkSource(source) : compile(source)
  } catch (error) { fail(error.message) }
  if (!result.ok) {
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ ok: false, command, file, errors: errorJson(result.errors) }) + '\n')
    } else {
      process.stderr.write(formatErrors(result.errors) + '\n')
    }
    process.exit(1)
  }

  if (command === 'check') {
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ ok: true, command, file, errors: [], ...(incremental ? { cached: result.cached } : {}) }) + '\n')
    } else {
      process.stdout.write(`ok: ${file} type-checks and effect-checks` + (result.cached ? ' (cached)' : '') + '\n')
    }
    return
  }

  let host = pythonEnabled ? createPythonHost({ python: pythonBin }) : {}
  if (hostFile) {
    try {
      const module = await import(pathToFileURL(resolve(hostFile)).href)
      const extra = module.default ?? module.host
      if (!extra || typeof extra !== 'object') throw new Error('Host module must export a default function map')
      host = { ...host, ...extra }
    } catch (error) { fail(error.message) }
  }

  if (command === 'test') {
    const tests = replay ? [] : await runTests(source, result.wasm, { host })
    let properties
    try { properties = await runProperties(source, result.wasm, { host, seed, cases, replay }) }
    catch (error) { fail(error.message) }
    const ok = tests.length + properties.length > 0 && [...tests, ...properties].every(t => t.ok)
    if (jsonMode) process.stdout.write(JSON.stringify({ ok, tests, ...(properties.length ? { properties } : {}) }) + '\n')
    else {
      if (!tests.length && !properties.length) process.stderr.write('romeo: no test_ or prop_ functions found\n')
      for (const test of tests) process.stdout.write((test.ok ? 'PASS ' : 'FAIL ') + test.name +
        (test.error ? ': ' + test.error : '') + '\n')
      for (const p of properties) process.stdout.write((p.ok ? 'PASS ' : 'FAIL ') + p.name +
        ' (' + (p.cases ?? 0) + ' cases)' + (p.error ? ': ' + p.error : '') +
        (p.replay ? "\nReplay: --replay '" + JSON.stringify(p.replay) + "'" : '') + '\n')
    }
    if (!ok) process.exitCode = 1
    return
  }

  if (command === 'bench') {
    try {
      const report = await benchmark(source, result.wasm, { entry, iterations, warmup, samples })
      process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    } catch (error) { fail(error.message) }
    return
  }

  if (command === 'web') {
    let dir
    try { dir = buildWeb(result.wasm, out ?? basename(file).replace(/\.romeo$/, '') + '-web') }
    catch (error) { fail(error.message) }
    process.stdout.write(jsonMode ? JSON.stringify({ ok: true, out: dir }) + '\n' : 'ok: generated ' + dir + '\n')
    return
  }

  if (command === 'app') {
    try { validateAppSource(source) } catch (error) { fail(error.message) }
    const dir = buildApp(result.wasm, { target, output: out ?? basename(file).replace(/\.romeo$/, '') + '-app', name: basename(file).replace(/\.romeo$/, '') })
    process.stdout.write(jsonMode ? JSON.stringify({ ok: true, command, target, out: dir }) + '\n' : 'ok: generated ' + target + ' app in ' + dir + '\n')
    return
  }

  if (command === 'build') {
    const target = out ?? file.replace(/\.romeo$/, '') + '.wasm'
    if (verifyReproducible) {
      try {
        const repeated = hasUses(source)
          ? compileProject(file, { sourceOverride: source })
          : compile(source)
        if (!repeated.ok) throw new Error('Second build failed: ' + repeated.errors.map(e => e.message).join('\n'))
        if (Buffer.compare(Buffer.from(result.wasm), Buffer.from(repeated.wasm)) !== 0)
          throw new Error('Build outputs differ across identical compilations')
      } catch (error) { fail(error.message) }
    }
    writeFileSync(target, result.wasm)
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ ok: true, command, file, out: target, bytes: result.wasm.byteLength,
        ...(verifyReproducible ? { reproducible: true, sha256: createHash('sha256').update(result.wasm).digest('hex') } : {}) }) + '\n')
    } else {
      process.stdout.write(`ok: built ${basename(target)} (${result.wasm.byteLength} bytes)` +
        (verifyReproducible ? `; reproducible sha256 ${createHash('sha256').update(result.wasm).digest('hex')}` : '') + '\n')
    }
    return
  }

  if (jsonMode) {
    const output = []
    try {
      await run(result.wasm, { entry, host, print: (v) => output.push(String(v)) })
    } catch (e) {
      const kind = e instanceof WebAssembly.RuntimeError ? 'trap' : 'runtime'
      process.stdout.write(JSON.stringify({ ok: false, command, file, entry, output, error: { kind, message: e.message } }) + '\n')
      process.exit(1)
    }
    process.stdout.write(JSON.stringify({ ok: true, command, file, entry, output }) + '\n')
    return
  }

  try {
    await run(result.wasm, { entry, host, print: (v) => process.stdout.write(String(v) + '\n') })
  } catch (e) {
    fail(e instanceof WebAssembly.RuntimeError ? `runtime trap: ${e.message}` : e.message)
  }
}

main(process.argv).catch((e) => fail(e && e.stack ? e.stack : String(e)))
