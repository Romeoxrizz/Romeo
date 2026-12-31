// Romeo compiler diagnostics.
import { classifyDiagnostic, extractSuggestion } from './diag.js'

export class RomeoError extends Error {
  constructor(message, line = 0, col = 0, options = {}) {
    super(message)
    this.name = 'RomeoError'
    this.line = line
    this.col = col
    const info = classifyDiagnostic(message)
    this.code = options.code ?? info.code
    this.severity = options.severity ?? info.severity
    this.suggestion = options.suggestion ?? extractSuggestion(message)
    this.context = { stage: info.stage, ...(options.context ?? {}) }
  }

  toString() {
    return this.line ? `${this.line}:${this.col}: ${this.message}` : this.message
  }
}
