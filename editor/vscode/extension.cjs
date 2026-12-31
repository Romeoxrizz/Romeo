const vscode = require('vscode')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

exports.activate = function (context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('romeo')
  const output = vscode.window.createOutputChannel('Romeo')
  const timers = new Map()
  let compiler
  let languageService
  function loadLanguageService() {
    return languageService ??= import(pathToFileURL(path.join(__dirname, 'compiler/src/language-service.js')).href)
  }
  function loadCompiler() {
    return compiler ??= import(pathToFileURL(path.join(__dirname, 'compiler/src/index.js')).href)
  }
  async function projectResult(doc, checkOnly) {
    const api = await loadCompiler()
    const source = doc.getText()
    const project = await import(pathToFileURL(path.join(__dirname, 'compiler/src/project.js')).href)
    if (doc.uri.scheme === 'file' && project.hasUses(source)) {
      return project.compileProject(doc.uri.fsPath, { checkOnly, sourceOverride: source })
    }
    return checkOnly ? api.checkSource(source) : api.compile(source)
  }
  async function checkDocument(doc) {
    if (doc.languageId !== 'romeo' || doc.isClosed) return
    const version = doc.version
    try {
      const { diagnosticRecord } = await loadCompiler()
      const result = await projectResult(doc, true)
      if (doc.isClosed || version !== doc.version) return
      const items = result.errors.filter(error => {
        if (!error.file || error.file === doc.uri.fsPath) return true
        output.appendLine(error.file + ':' + error.line + ': ' + error.message)
        return false
      }).map(error => {
        const d = diagnosticRecord(error)
        const line = Math.min(Math.max((d.line ?? 1) - 1, 0), doc.lineCount - 1)
        const col = Math.min(Math.max((d.col ?? 1) - 1, 0), doc.lineAt(line).text.length)
        const end = Math.min(col + 1, doc.lineAt(line).text.length)
        const item = new vscode.Diagnostic(new vscode.Range(line, col, line, end), d.message, vscode.DiagnosticSeverity.Error)
        item.code = d.code
        item.source = 'Romeo'
        return item
      })
      diagnostics.set(doc.uri, items)
    } catch (error) {
      diagnostics.delete(doc.uri)
      output.appendLine('Compiler error: ' + error.message)
    }
  }
  async function runCurrent(withPython = false) {
    const doc = vscode.window.activeTextEditor?.document
    if (!doc || doc.languageId !== 'romeo') return
    try {
      const result = await projectResult(doc, false)
      output.clear()
      output.show(true)
      if (!result.ok) {
        for (const error of result.errors) output.appendLine(error.toString())
        return
      }
      const runner = await import(pathToFileURL(path.join(__dirname, 'compiler/src/runner.js')).href)
      let host = {}
      if (withPython) {
        const bridge = await import(pathToFileURL(path.join(__dirname, 'compiler/src/python-host.js')).href)
        const python = vscode.workspace.getConfiguration('romeo.python').get('executable') || undefined
        host = bridge.createPythonHost({ python })
      }
      await runner.run(result.wasm, { host, print: value => output.appendLine(String(value)) })
    } catch (error) {
      output.appendLine(error.message)
      output.show(true)
    }
  }
  function schedule(doc) {
    if (doc.languageId !== 'romeo') return
    const key = doc.uri.toString()
    clearTimeout(timers.get(key))
    timers.set(key, setTimeout(() => { timers.delete(key); void checkDocument(doc) }, 250))
  }
  context.subscriptions.push(diagnostics, output,
    vscode.debug.registerDebugAdapterDescriptorFactory('romeo-gdb', {
      createDebugAdapterDescriptor(session) {
        const executable = session.configuration.gdbPath || 'gdb'
        return new vscode.DebugAdapterExecutable(executable, ['--quiet', '--interpreter=dap'])
      }
    }),
    vscode.languages.registerCompletionItemProvider('romeo', {
      async provideCompletionItems(doc) {
        const service = await loadLanguageService()
        return service.completions(doc.getText()).map(name => new vscode.CompletionItem(name))
      }
    }),
    vscode.languages.registerHoverProvider('romeo', {
      async provideHover(doc, position) {
        const service = await loadLanguageService()
        const symbol = service.symbolsFor(doc.getText()).find(s => s.name === service.wordAt(doc.getText(), position))
        return symbol ? new vscode.Hover(symbol.signature) : undefined
      }
    }),
    vscode.workspace.onDidOpenTextDocument(doc => void checkDocument(doc)),
    vscode.workspace.onDidChangeTextDocument(e => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument(doc => {
      const key = doc.uri.toString()
      clearTimeout(timers.get(key))
      timers.delete(key)
      diagnostics.delete(doc.uri)
    }),
    vscode.commands.registerCommand('romeo.run', () => runCurrent()),
    vscode.commands.registerCommand('romeo.runPython', () => runCurrent(true)),
    { dispose() { for (const timer of timers.values()) clearTimeout(timer) } }
  )
  for (const doc of vscode.workspace.textDocuments) void checkDocument(doc)
}
