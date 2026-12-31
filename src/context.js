// Compiler context: explicit ownership of the semantic environments.
// The checker receives one context per compilation instead of reaching for hidden
// global state. Every map/set here has one owner and is passed explicitly to stages.
import { KNOWN_EFFECTS } from './constants.js'

export const DEFAULT_TARGET = Object.freeze({
  name: 'wasm32',
  maxGenericInstances: 256,
  maxTypeInstances: 256,
})

export function createCompilerContext(options = {}) {
  const target = { ...DEFAULT_TARGET, ...(options.target ?? {}) }
  const context = {
    target,
    diagnostics: [],
    typeEnv: {
      types: new Map(), // concrete / non-generic struct & enum shells by name
      genericTypes: new Map(), // generic struct/enum templates by base name
      typeCache: new Map(), // instantiated generic type name -> concrete shell
      constants: new Map(), // evaluated top-level constants
    },
    symbolEnv: {
      functions: new Map(), // function name -> signature info (includes instances and impl methods)
      genericTemplates: new Map(), // generic function template by base name
      instances: [], // monomorphised generic function clones (AST) for codegen
    },
    traitEnv: {
      traits: new Map(), // trait name -> { name, methods, def }
      impls: new Map(), // `${trait}\0${typeName}` -> { trait, typeKey, methods }
      implsByType: new Map(), // typeName -> Map(methodName -> [{ trait, fnName, info }])
    },
    effectEnv: {
      known: KNOWN_EFFECTS,
    },
    state: {
      instanceCount: 0,
      typeInstanceCount: 0,
      implFunctions: [],
    },
    addError(error) {
      context.diagnostics.push(error)
      return error
    },
  }
  return context
}
