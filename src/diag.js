// Romeo structured diagnostics (single authoritative classifier).
// Every compile diagnostic gets a stable code, a severity, a stage and an optional
// suggestion extracted from "did you mean 'x'?" text. Human-readable messages are not
// changed by this module.

// Stable diagnostic codes. Add new codes here; never renumber existing ones.
export const DIAGNOSTIC_CODES = {
  E0001: 'uncategorized compiler error',
  E1001: 'lexical or syntax error',
  E1002: 'unsupported feature or compiler limit',
  E2001: 'unknown name',
  E2002: 'duplicate declaration or definition',
  E2003: 'declaration conflict or reserved builtin',
  E3001: 'type mismatch or invalid operation',
  E3002: 'trait or impl error',
  E3003: 'generic type or inference error',
  E4001: 'effect error',
  E5001: 'pattern or match error',
  E6001: 'constant, array or layout error',
}

// Ordered rules: first matching rule wins. Patterns run on the unchanged message.
const RULES = [
  [/uses effect|unknown effect|cannot declare needs/, 'E4001', 'effects'],
  [/not supported|limit \(\d+\)|too large|not generic and takes no type arguments|is not generic|may not be changing/, 'E1002', 'limits'],
  [/trait |impl |method '|does not implement trait|unknown trait|duplicate bound/, 'E3002', 'traits'],
  [/type parameter|type argument|cannot infer|generic (instantiation|type|trait|method|impl)|shadows a declared type/, 'E3003', 'generics'],
  [/match |pattern|exhaustive/, 'E5001', 'patterns'],
  [/unknown (variable|function|type|enum|trait|constant|effect|field|variant|method)/, 'E2001', 'names'],
  [/duplicate |already declared|is a builtin and cannot be redefined|conflicts with/, 'E2002', 'names'],
  [/constant|array length|cannot be negative|repeat count|const '/, 'E6001', 'constants'],
  [/expected |unexpected character|unterminated|unknown escape|invalid number literal|empty array literals|const declarations are only allowed|only a call, if or match|declares a signature only|cannot declare needs|must start with a 'self' parameter|is only allowed|unexpected argument/, 'E1001', 'syntax'],
  [/must be |must return|must produce|is declared .* but|returns .*, but|has different types|expects \d+|cannot assign|cannot compare|cannot index|cannot access|cannot cast|cannot apply|cannot bind|cannot index|has no field|has no variant|is not a struct|is not an enum|is a struct, not an enum|is an enum, not a struct|both produce|found |has type /, 'E3001', 'types'],
]

export function classifyDiagnostic(message) {
  const text = String(message)
  for (const [pattern, code, stage] of RULES) {
    if (pattern.test(text)) return { code, severity: 'error', stage }
  }
  return { code: 'E0001', severity: 'error', stage: 'compiler' }
}

export function extractSuggestion(message) {
  const m = /did you mean '([^']+)'\?/.exec(String(message))
  return m ? m[1] : null
}

// Build a plain diagnostic record for tooling (keeps the human message intact).
export function diagnosticRecord(error) {
  return {
    ...(error.file ? { file: error.file } : {}),
    code: error.code ?? classifyDiagnostic(error.message).code,
    severity: error.severity ?? 'error',
    message: error.message,
    line: typeof error.line === 'number' && error.line > 0 ? error.line : null,
    col: typeof error.line === 'number' && error.line > 0 ? error.col : null,
    context: error.context ?? {},
    suggestion: error.suggestion ?? extractSuggestion(error.message),
  }
}
