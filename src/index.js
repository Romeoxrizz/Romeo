// Romeo compiler entry point: source text -> diagnostics + WebAssembly bytes.
import { RomeoError } from './errors.js'
import { parse } from './parser.js'
import { check, KNOWN_EFFECTS, BUILTINS } from './checker.js'
import { emitWasm } from './wasm.js'
import { compile, compileWithReport, checkSource, STAGES, parseStage, checkStage, emitStage } from './pipeline.js'

export { RomeoError } from './errors.js'
export { parse } from './parser.js'
export { lex } from './lexer.js'
export { check, KNOWN_EFFECTS, BUILTINS } from './checker.js'
export { emitWasm } from './wasm.js'
export { compile, compileWithReport, checkSource, STAGES, parseStage, checkStage, emitStage }
export { DIAGNOSTIC_CODES, classifyDiagnostic, diagnosticRecord } from './diag.js'
export { createCompilerContext, DEFAULT_TARGET } from './context.js'
export { VERSION } from './version.js'
export { TaskScope, TaskCancelledError } from './tasks.js'
export { interpret, RomeoRuntimeError } from './interpreter.js'
