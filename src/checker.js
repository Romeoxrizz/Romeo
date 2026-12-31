// Romeo type and effect checker (0.4).
//
// Types: 'i32' | 'f64' | 'bool' | 'str' | 'void' | 'error'
//      | { kind: 'array', elem: Type, len: number }
//      | { kind: 'struct', name, fields, fieldMap, size }
//      | { kind: 'enum', name, variants, variantMap, size }
// Effects: a function lists the effects it needs in `needs { ... }`. Calling something that
// needs an effect is only allowed when the caller declares that effect too. `print` needs Stdio.
//
// Top-level `const` declarations are evaluated first (constant folding); references to them
// are replaced by their literal values during checking, so codegen never sees them.
import { BUILTINS, DENSE_BUILTINS } from './builtins.js'
import { KERNEL_API } from './kernel-api.js'
import { RomeoError } from './errors.js'
import { KNOWN_EFFECTS } from './constants.js'
import {
  SCALARS, isArray, isStruct, isEnum, typeName, sameType, compatible,
  withSuggestion, slotSize, compareBytes, satF64ToI32,
} from './types.js'
import { evalConst } from './const_eval.js'
import { layoutStruct as layoutStructFn, layoutEnum as layoutEnumFn } from './layout.js'
import { createCompilerContext } from './context.js'
import {
  findMethodCandidates, methodNamesForType, implKey, mangleMethodName,
  hasImpl as hasTraitImpl,
} from './traits.js'
import { PRINTABLE, PRINT_IMPORT, TO_STR_IMPORT, OUT_OF_BOUNDS_IMPORT, STR_IMPORT } from './abi.js'

export { KNOWN_EFFECTS }
export {
  // Expression operator classes used by checkBinary/checkMatch.
}
const CMP = new Set(['<', '<=', '>', '>='])
const EQ = new Set(['==', '!='])
const LOGIC = new Set(['&&', '||'])
export {
  SCALARS, isArray, isStruct, isEnum, typeName, sameType, compatible,
  withSuggestion, slotSize, compareBytes, satF64ToI32,
}

export { BUILTINS } from './builtins.js'
// Two-string builtins that return bool (or i32 for index_of); implemented by host imports.
export const STRING_PAIR_BUILTINS = {
  contains: 'bool',
  starts_with: 'bool',
  ends_with: 'bool',
  index_of: 'i32',
}
// ── checker ──────────────────────────────────────────────────────────────────────────────────
// Input: raw AST from the parser plus an optional explicit compiler context.
// Output: annotated AST, function signatures, constants, monomorphised instances and
// diagnostics. Invariant: on success every name/type/effect/trait is resolved; on
// failure diagnostics are returned and the caller must not emit code.
export function check(program, options = {}) {
  const compiler = options.context ?? createCompilerContext(options)
  const errors = compiler.diagnostics
  const functions = compiler.symbolEnv.functions
  const genericTemplates = compiler.symbolEnv.genericTemplates
  const genericTypes = compiler.typeEnv.genericTypes
  const typeCache = compiler.typeEnv.typeCache
  const instances = compiler.symbolEnv.instances
  const state = compiler.state
  const constants = compiler.typeEnv.constants
  const typeDefs = compiler.typeEnv.types
  // DenseBuffer is an opaque runtime allocation. Its layout is shared by the
  // native and Wasm intrinsics and cannot be constructed or accessed as a struct.
  const denseParam = { name: 'T', line: 1, col: 1 }
  const denseDef = { kind: 'struct', name: 'DenseBuffer', typeParams: [denseParam], line: 1, col: 1,
    fields: [{ name: 'capacity', type: 'i32', line: 1, col: 1 },
      { name: 'first', type: { kind: 'name', name: 'T', args: [], line: 1, col: 1 }, line: 1, col: 1 }] }
  genericTypes.set('DenseBuffer', { name: 'DenseBuffer', kind: 'struct', def: denseDef,
    typeParams: [denseParam], typeParamNames: new Set(['T']) })
  const traits = compiler.traitEnv.traits
  const impls = compiler.traitEnv.impls
  const implsByType = compiler.traitEnv.implsByType
  const err = (line, col, message) => errors.push(new RomeoError(message, line, col))
  const structs = program.structs ?? []
  const enums = program.enums ?? []
  const typeDecls = [...structs, ...enums]

  // Pass -1: collect type names first so fields, function signatures and constants may
  // refer to any struct/enum in the program (including mutually recursive ones). Fields
  // are laid out after constants are known, because array lengths can use constants.
  for (const def of typeDecls) {
    if (typeDefs.has(def.name) || genericTypes.has(def.name)) {
      err(def.line, def.col, `duplicate type '${def.name}'`)
      continue
    }
    const typeParams = def.typeParams ?? []
    if (typeParams.length > 0) {
      const typeParamNames = new Set()
      for (const tp of typeParams) {
        if (typeParamNames.has(tp.name)) err(tp.line, tp.col, `duplicate type parameter '${tp.name}'`)
        typeParamNames.add(tp.name)
      }
      genericTypes.set(def.name, { name: def.name, kind: def.kind, def, typeParams, typeParamNames })
    } else {
      const shell = def.kind === 'struct'
        ? { kind: 'struct', name: def.name, def, fields: [], fieldMap: new Map(), size: 0 }
        : { kind: 'enum', name: def.name, def, variants: [], variantMap: new Map(), size: 0 }
      typeDefs.set(def.name, shell)
    }
  }

  // Raw type-parameter names used by a declaration (nested generic arguments count as
  // uses of their own arguments, not of the generic type's name).
  const rawNamesIn = (raw, out) => {
    if (!raw || typeof raw !== 'object') return out
    if (raw.kind === 'name') {
      if (raw.args && raw.args.length > 0) for (const a of raw.args) rawNamesIn(a, out)
      else out.add(raw.name)
    } else if (raw.kind === 'array') rawNamesIn(raw.elem, out)
    return out
  }
  for (const tmpl of genericTypes.values()) {
    if (tmpl.def === denseDef) continue
    for (const tp of tmpl.typeParams) {
      if (typeDefs.has(tp.name) || genericTypes.has(tp.name)) {
        err(tp.line, tp.col, `type parameter '${tp.name}' shadows a declared type; rename it`)
      }
    }
    const used = new Set()
    if (tmpl.kind === 'struct') for (const f of tmpl.def.fields) rawNamesIn(f.type, used)
    else for (const v of tmpl.def.variants) for (const raw of v.fields) rawNamesIn(raw, used)
    for (const tp of tmpl.typeParams) {
      if (!used.has(tp.name)) {
        const what = tmpl.kind === 'struct' ? 'field type' : 'variant field type'
        err(tp.line, tp.col, `type parameter '${tp.name}' of ${tmpl.kind} '${tmpl.name}' must appear in at least one ${what}`)
      }
    }
  }

  // Turn a parsed type (primitives as strings, arrays with raw lengths, named types)
  // into a checked type. `bindings` maps generic type parameter names to concrete types.
  // Array lengths must resolve to a non-negative i32 constant.
  const resolveArrayLen = (raw) => {
    let len = raw.len
    if (typeof len !== 'number') {
      const c = constants.get(len.name)
      if (!c) {
        err(len.line, len.col, `unknown constant '${len.name}' used as an array length`)
        return null
      }
      if (c.type !== 'i32') {
        err(len.line, len.col, `array length '${len.name}' must be an i32 constant, found ${typeName(c.type)}`)
        return null
      }
      len = c.value
    }
    if (len < 0) {
      err(raw.line, raw.col, `array length cannot be negative (${len})`)
      return null
    }
    return len
  }

  const resolveTypeWith = (raw, bindings) => {
    if (typeof raw === 'string') return raw
    if (raw && raw.kind === 'name') {
      const args = raw.args ?? []
      if (bindings && bindings.has(raw.name)) {
        if (args.length > 0) {
          err(raw.line, raw.col, `type parameter '${raw.name}' cannot take type arguments`)
          return 'error'
        }
        return bindings.get(raw.name)
      }
      if (typeDefs.has(raw.name)) {
        if (args.length > 0) {
          err(raw.line, raw.col, `type '${raw.name}' is not generic and takes no type arguments`)
          return 'error'
        }
        return typeDefs.get(raw.name)
      }
      const tmpl = genericTypes.get(raw.name)
      if (tmpl) {
        if (args.length !== tmpl.typeParams.length) {
          err(raw.line, raw.col, `type '${raw.name}' expects ${tmpl.typeParams.length} type argument${tmpl.typeParams.length === 1 ? '' : 's'}, found ${args.length}`)
          return 'error'
        }
        const typeArgs = args.map((a) => resolveTypeWith(a, bindings))
        if (typeArgs.some((t) => t === 'error')) return 'error'
        return instantiateType(tmpl, typeArgs, raw)
      }
      err(raw.line, raw.col, withSuggestion(`unknown type '${raw.name}'`, raw.name, [...typeDefs.keys(), ...genericTypes.keys()]))
      return 'error'
    }
    if (raw && raw.kind === 'array') {
      const elem = resolveTypeWith(raw.elem, bindings)
      const len = resolveArrayLen(raw)
      if (len === null) return 'error'
      if (len * slotSize(elem) > 2147483647) {
        err(raw.line, raw.col, `array type [${typeName(elem)}; ${len}] is too large (it would need more than 2 GiB of memory)`)
        return 'error'
      }
      return { kind: 'array', elem, len }
    }
    return 'error'
  }
  const resolveType = (raw) => resolveTypeWith(raw, null)

  // Raw type inference for a generic call: match a template parameter type (which may name
  // type parameters) against a concrete argument type and extend `bindings`.
  const rawTypeName = (raw, bindings) => {
    if (typeof raw === 'string') return raw
    if (raw && raw.kind === 'name') {
      const args = raw.args ?? []
      if (args.length > 0) return `${raw.name}<${args.map((a) => rawTypeName(a, bindings)).join(', ')}>`
      return bindings && bindings.has(raw.name) ? typeName(bindings.get(raw.name)) : raw.name
    }
    if (raw && raw.kind === 'array') {
      let len = raw.len
      if (typeof len !== 'number') {
        const c = constants.get(len.name)
        len = c && c.type === 'i32' ? c.value : len.name
      }
      return `[${rawTypeName(raw.elem, bindings)}; ${len}]`
    }
    return '?'
  }

  const unifyRaw = (raw, actual, bindings, typeParamNames) => {
    if (actual === 'error') return true
    if (typeof raw === 'string') return compatible(actual, raw)
    if (raw && raw.kind === 'name') {
      const args = raw.args ?? []
      if (typeParamNames.has(raw.name)) {
        if (args.length > 0) return false
        if (bindings.has(raw.name)) return compatible(actual, bindings.get(raw.name))
        bindings.set(raw.name, actual)
        return true
      }
      const tmpl = genericTypes.get(raw.name)
      if (tmpl) {
        // actual must be a concrete instantiation of the same generic type with the
        // same number of type arguments; unify each argument type in turn.
        if (!actual || typeof actual !== 'object' || actual.baseName !== raw.name) return false
        if (!Array.isArray(actual.typeArgs) || actual.typeArgs.length !== args.length) return false
        for (let i = 0; i < args.length; i++) {
          if (!unifyRaw(args[i], actual.typeArgs[i], bindings, typeParamNames)) return false
        }
        return true
      }
      if (args.length > 0) return false
      const declared = typeDefs.get(raw.name)
      return declared ? compatible(actual, declared) : false
    }
    if (raw && raw.kind === 'array') {
      if (!isArray(actual)) return false
      const len = resolveArrayLen(raw)
      if (len === null || actual.len !== len) return false
      return unifyRaw(raw.elem, actual.elem, bindings, typeParamNames)
    }
    return false
  }

  // Layout is owned by layout.js; these wrappers bind the checker resolver and error sink.
  const layoutEnv = {
    resolveType: (raw, bindings) => resolveTypeWith(raw, bindings),
    error: (node, message) => err(node.line, node.col, message),
  }
  const layoutStruct = (shell, bindings) => layoutStructFn(shell, bindings, layoutEnv)
  const layoutEnum = (shell, bindings) => layoutEnumFn(shell, bindings, layoutEnv)

  // Instantiate a generic struct/enum declaration for one combination of concrete type
  // arguments. The shell is cached before its fields are laid out, so recursive generic
  // types such as `enum List<T> { Nil, Cons(T, List<T>) }` resolve to the same shell.
  const instantiateType = (tmpl, typeArgs, atNode) => {
    const specName = `${tmpl.name}<${typeArgs.map(typeName).join(', ')}>`
    const cached = typeCache.get(specName)
    if (cached) return cached
    if (state.typeInstanceCount >= 256) {
      err(atNode.line, atNode.col, `generic type instantiation limit (256) exceeded while instantiating '${specName}'; a recursive generic type may be changing its type arguments forever`)
      return 'error'
    }
    state.typeInstanceCount += 1
    const shell = tmpl.kind === 'struct'
      ? { kind: 'struct', name: specName, baseName: tmpl.name, typeArgs, def: tmpl.def, fields: [], fieldMap: new Map(), size: 0 }
      : { kind: 'enum', name: specName, baseName: tmpl.name, typeArgs, def: tmpl.def, variants: [], variantMap: new Map(), size: 0 }
    typeCache.set(specName, shell)
    const bindings = new Map(tmpl.typeParams.map((tp, i) => [tp.name, typeArgs[i]]))
    if (tmpl.kind === 'struct') layoutStruct(shell, bindings)
    else layoutEnum(shell, bindings)
    return shell
  }

  // Pass 0: evaluate top-level constants in source order.
  for (const c of program.consts) {
    if (BUILTINS.has(c.name)) {
      err(c.line, c.col, `'${c.name}' is a builtin and cannot be redefined`)
      continue
    }
    if (constants.has(c.name)) {
      err(c.line, c.col, `duplicate constant '${c.name}'`)
      continue
    }
    const env = { constants, resolveType, err: (node, message) => errors.push(new RomeoError(message, node.line, node.col)) }
    const result = evalConst(c.init, env)
    if (!result) continue
    let { type, value } = result
    if (c.type) {
      const declared = resolveType(c.type)
      if (declared !== 'error' && !compatible(declared, type)) {
        err(c.line, c.col, `const '${c.name}' is declared ${typeName(declared)} but its value has type ${typeName(type)}`)
      }
      if (declared !== 'error') type = declared
    }
    constants.set(c.name, { value, type })
  }

  // Pass 0.5: lay out non-generic struct fields and enum variants now that constants are
  // known. Generic declarations are laid out on first instantiation.
  for (const def of typeDecls) {
    if ((def.typeParams ?? []).length > 0) continue
    const shell = typeDefs.get(def.name)
    if (!shell || shell.def !== def) continue // duplicate declaration
    if (def.kind === 'struct') layoutStruct(shell, null)
    else layoutEnum(shell, null)
  }

  // Pass 0.75: collect trait declarations. Trait methods are signatures only: the
  // receiver is `self` (typed per impl), the remaining parameters and the return type
  // are checked here so every impl is compared against one resolved signature.
  for (const td of program.traits ?? []) {
    if (traits.has(td.name)) {
      err(td.line, td.col, `duplicate trait '${td.name}'`)
      continue
    }
    if (typeDefs.has(td.name) || genericTypes.has(td.name)) {
      err(td.line, td.col, `trait '${td.name}' conflicts with a type of the same name`)
      continue
    }
    const methods = new Map()
    for (const m of td.methods) {
      if (methods.has(m.name)) {
        err(m.line, m.col, `duplicate method '${m.name}' in trait '${td.name}'`)
        continue
      }
      if (m.params.length === 0 || !m.params[0].isSelf) {
        err(m.line, m.col, `method '${m.name}' in trait '${td.name}' must start with a 'self' parameter`)
        continue
      }
      const params = []
      for (let i = 1; i < m.params.length; i++) params.push(resolveType(m.params[i].type))
      const ret = m.ret === null ? 'void' : resolveType(m.ret)
      methods.set(m.name, { name: m.name, params, ret, line: m.line, col: m.col })
    }
    traits.set(td.name, { name: td.name, methods, def: td })
  }

  // Bound check for a generic call: every concrete type argument must have an impl of
  // each trait named in the type parameter's bounds.
  const hasImpl = (traitName, type) => hasTraitImpl(impls, traitName, type)
  const checkBounds = (template, bindings, node) => {
    let ok = true
    for (const tp of template.typeParams) {
      const bounds = tp.bounds ?? []
      if (bounds.length === 0) continue
      const actual = bindings.get(tp.name)
      if (!actual || actual === 'error') continue
      for (const b of bounds) {
        if (!traits.has(b.name)) continue // reported at declaration time
        if (!hasImpl(b.name, actual)) {
          ok = false
          err(node.line, node.col, `type '${typeName(actual)}' does not implement trait '${b.name}' (required by type parameter '${tp.name}' of '${template.name}')`)
        }
      }
    }
    return ok
  }

  // Pass 1: collect concrete function signatures and generic function templates.
  const collectNeeds = (fn) => {
    const needs = new Set()
    for (const e of fn.needs) {
      if (!KNOWN_EFFECTS.has(e.name)) {
        err(e.line, e.col, `unknown effect '${e.name}' (known effects: ${[...KNOWN_EFFECTS].join(', ')})`)
      }
      needs.add(e.name)
    }
    return [...needs]
  }

  for (const fn of program.fns) {
    const typeParams = fn.typeParams ?? []
    if (BUILTINS.has(fn.name)) {
      err(fn.line, fn.col, `'${fn.name}' is a builtin and cannot be redefined`)
      continue
    }
    if (constants.has(fn.name)) {
      err(fn.line, fn.col, `'${fn.name}' is already declared as a constant`)
      continue
    }
    if (functions.has(fn.name) || genericTemplates.has(fn.name)) {
      err(fn.line, fn.col, `duplicate function '${fn.name}'`)
      continue
    }
    const seenParams = new Set()
    for (const p of fn.params) {
      if (seenParams.has(p.name)) err(p.line, p.col, `duplicate parameter '${p.name}'`)
      seenParams.add(p.name)
    }
    if (typeParams.length > 0) {
      if (fn.name === 'main') {
        err(fn.line, fn.col, "fn 'main' cannot have type parameters")
        continue
      }
      const typeParamNames = new Set()
      for (const tp of typeParams) {
        if (typeParamNames.has(tp.name)) {
          err(tp.line, tp.col, `duplicate type parameter '${tp.name}'`)
        }
        typeParamNames.add(tp.name)
        if (typeDefs.has(tp.name)) {
          err(tp.line, tp.col, `type parameter '${tp.name}' shadows a declared type; rename it`)
        }
        const seenBounds = new Set()
        for (const b of tp.bounds ?? []) {
          if (!traits.has(b.name)) {
            err(b.line, b.col, withSuggestion(`unknown trait '${b.name}' in bound of type parameter '${tp.name}'`, b.name, traits.keys()))
          }
          if (seenBounds.has(b.name)) err(b.line, b.col, `duplicate bound '${b.name}' on type parameter '${tp.name}'`)
          seenBounds.add(b.name)
        }
      }
      const used = new Set()
      const scan = (raw) => {
        if (!raw || typeof raw !== 'object') return
        if (raw.kind === 'name') {
          if (raw.args && raw.args.length > 0) for (const a of raw.args) scan(a)
          else used.add(raw.name)
          return
        }
        if (raw.kind === 'array') scan(raw.elem)
      }
      for (const p of fn.params) scan(p.type)
      if (fn.ret) scan(fn.ret)
      for (const tp of typeParams) {
        if (!used.has(tp.name)) {
          err(tp.line, tp.col, `type parameter '${tp.name}' of '${fn.name}' must appear in a parameter type (type arguments are inferred at the call site)`)
        }
      }
      // Validate non-parameter type names and array lengths once, at declaration time.
      const validateRaw = (raw) => {
        if (!raw || typeof raw !== 'object') return
        if (raw.kind === 'name') {
          const args = raw.args ?? []
          if (typeParamNames.has(raw.name)) {
            if (args.length > 0) err(raw.line, raw.col, `type parameter '${raw.name}' cannot take type arguments`)
            return
          }
          const tmplType = genericTypes.get(raw.name)
          if (tmplType) {
            if (args.length !== tmplType.typeParams.length) {
              err(raw.line, raw.col, `type '${raw.name}' expects ${tmplType.typeParams.length} type argument${tmplType.typeParams.length === 1 ? '' : 's'}, found ${args.length}`)
            }
            for (const a of args) validateRaw(a)
            return
          }
          if (!typeDefs.has(raw.name)) {
            err(raw.line, raw.col, withSuggestion(`unknown type '${raw.name}'`, raw.name, [...typeDefs.keys(), ...genericTypes.keys()]))
          } else if (args.length > 0) {
            err(raw.line, raw.col, `type '${raw.name}' is not generic and takes no type arguments`)
          }
          return
        }
        if (raw.kind === 'array') {
          if (typeof raw.len !== 'number' && !constants.has(raw.len.name)) {
            err(raw.len.line, raw.len.col, `unknown constant '${raw.len.name}' used as an array length`)
          } else {
            resolveArrayLen(raw)
          }
          validateRaw(raw.elem)
        }
      }
      for (const p of fn.params) validateRaw(p.type)
      if (fn.ret) validateRaw(fn.ret)
      genericTemplates.set(fn.name, {
        name: fn.name,
        typeParams,
        typeParamNames,
        decl: fn,
        needs: collectNeeds(fn),
      })
      continue
    }
    const params = fn.params.map((p) => resolveType(p.type))
    functions.set(fn.name, {
      name: fn.name,
      params,
      ret: fn.ret === null ? 'void' : resolveType(fn.ret),
      needs: collectNeeds(fn),
      decl: fn,
    })
  }

  // Check one concrete function body (a non-generic declaration or a monomorphised clone).
  // Generic clones carry `diagnosticName` so messages name the original template.
  const checkFunctionBody = (fn, info, resolveTypeForCtx) => {
    const label = fn.diagnosticName ?? fn.name
    const ctx = {
      fn,
      ret: info.ret,
      needs: new Set(info.needs),
      usedEffects: new Map(),
      scopes: [new Map(fn.params.map((p, i) => [p.name, info.params[i]]))],
      sawReturn: false,
      errors,
      functions,
      genericTemplates,
      constants,
      types: typeDefs,
      genericTypes,
      traits,
      implsByType,
      checkBounds,
      instantiateType,
      resolveType: resolveTypeForCtx,
      rawTypeName,
      unifyRaw,
      instantiate: instantiateGeneric,
      loopDepth: 0,
    }
    const bodyType = checkBlock(fn.body, ctx, info.ret !== 'void' ? info.ret : undefined) 
    for (const [effect, use] of ctx.usedEffects) {
      err(use.line, use.col, `fn '${label}' uses effect '${effect}' (via '${use.callee}') but does not declare it; add needs { ${effect} } to its signature`)
    }
    if (info.ret === 'void') {
      if (bodyType !== 'void' && bodyType !== 'error') {
        const at = fn.body.tail ?? fn
        err(at.line, at.col, `fn '${label}' returns nothing, but its body produces ${typeName(bodyType)}`)
      }
    } else if (bodyType === 'void') {
      if (!ctx.sawReturn) {
        err(fn.body.line, fn.body.col, `fn '${label}' must return ${typeName(info.ret)}, but its body produces no value`)
      }
    } else if (!compatible(bodyType, info.ret)) {
      const at = fn.body.tail ?? fn
      err(at.line, at.col, `fn '${label}' returns ${typeName(info.ret)}, but its body has type ${typeName(bodyType)}`)
    }
  }

  // Monomorphise a generic template for one combination of inferred type arguments.
  // The body is cloned and type-checked per instance, so every AST annotation is concrete;
  // recursion finds the placeholder in `functions` before the body is checked.
  const instantiateGeneric = (template, typeBindings, atNode) => {
    const typeArgs = template.typeParams.map((tp) => typeBindings.get(tp.name))
    const specName = `${template.name}<${typeArgs.map(typeName).join(', ')}>`
    const existing = functions.get(specName)
    if (existing) return existing
    if (state.instanceCount >= 256) {
      err(atNode.line, atNode.col, `generic instantiation limit (256) exceeded while instantiating '${specName}'; a recursive generic function may be changing its type arguments forever`)
      return null
    }
    state.instanceCount += 1
    const clone = structuredClone(template.decl)
    clone.name = specName
    clone.diagnosticName = template.name
    clone.typeParams = []
    const params = []
    for (let i = 0; i < clone.params.length; i++) {
      const t = resolveTypeWith(template.decl.params[i].type, typeBindings)
      clone.params[i].type = t
      params.push(t)
    }
    const ret = template.decl.ret === null ? 'void' : resolveTypeWith(template.decl.ret, typeBindings)
    clone.ret = ret === 'void' ? null : ret
    const info = {
      name: specName,
      params,
      ret,
      needs: [...template.needs],
      decl: clone,
      baseName: template.name,
      typeArgs,
    }
    functions.set(specName, info)
    instances.push(clone)
    checkFunctionBody(clone, info, (raw) => resolveTypeWith(raw, typeBindings))
    return info
  }

  // Pass 1b: collect trait impls. Each impl method becomes an ordinary internal
  // function `$Trait$Type$method` whose first parameter is `self`; a method call is
  // rewritten by the checker to a direct call, so dispatch is static (no tables).
  const implFunctions = []
  for (const impl of program.impls ?? []) {
    const trait = traits.get(impl.traitName)
    if (!trait) {
      err(impl.line, impl.col, withSuggestion(`unknown trait '${impl.traitName}'`, impl.traitName, traits.keys()))
      continue
    }
    const targetType = resolveType(impl.target)
    if (targetType === 'error') continue
    const typeKey = typeName(targetType)
    const key = implKey(trait.name, typeKey)
    if (impls.has(key)) {
      err(impl.line, impl.col, `duplicate impl of trait '${trait.name}' for type '${typeKey}'`)
      continue
    }
    const entry = { trait: trait.name, typeKey, methods: new Map() }
    impls.set(key, entry)
    for (const fn of impl.methods) {
      const mname = fn.name
      if (entry.methods.has(mname)) {
        err(fn.line, fn.col, `duplicate method '${mname}' in impl of '${trait.name}' for '${typeKey}'`)
        continue
      }
      const sig = trait.methods.get(mname)
      if (!sig) {
        err(fn.line, fn.col, withSuggestion(`trait '${trait.name}' has no method '${mname}'`, mname, trait.methods.keys()))
        continue
      }
      if (fn.params.length === 0 || !fn.params[0].isSelf) {
        err(fn.line, fn.col, `method '${mname}' in impl of '${trait.name}' for '${typeKey}' must start with a 'self' parameter`)
        continue
      }
      const params = []
      for (let i = 0; i < fn.params.length; i++) {
        const p = fn.params[i]
        let t
        if (i === 0 && p.isSelf) t = targetType
        else t = resolveType(p.type)
        p.type = t
        params.push(t)
      }
      const ret = fn.ret === null ? 'void' : resolveType(fn.ret)
      if (fn.ret !== null) fn.ret = ret
      if (params.length !== sig.params.length + 1) {
        err(fn.line, fn.col, `method '${mname}' of impl '${trait.name} for ${typeKey}' expects ${sig.params.length + 1} parameter${sig.params.length + 1 === 1 ? '' : 's'} (including self), found ${params.length}`)
      }
      const count = Math.min(params.length - 1, sig.params.length)
      for (let i = 0; i < count; i++) {
        if (!sameType(params[i + 1], sig.params[i])) {
          err(fn.params[i + 1].line, fn.params[i + 1].col, `parameter '${fn.params[i + 1].name}' of method '${mname}' has type ${typeName(params[i + 1])}, but trait '${trait.name}' declares ${typeName(sig.params[i])}`)
        }
      }
      if (!sameType(ret, sig.ret)) {
        err(fn.line, fn.col, `method '${mname}' of impl '${trait.name} for ${typeKey}' returns ${typeName(ret)}, but trait '${trait.name}' declares ${typeName(sig.ret)}`)
      }
      const fnName = mangleMethodName(trait.name, typeKey, mname)
      const originalName = fn.name
      fn.name = fnName
      fn.diagnosticName = `${trait.name} for ${typeKey}.${originalName}`
      const info = { name: fnName, params, ret, needs: collectNeeds(fn), decl: fn }
      functions.set(fnName, info)
      entry.methods.set(mname, info)
      let byType = implsByType.get(typeKey)
      if (!byType) { byType = new Map(); implsByType.set(typeKey, byType) }
      let list = byType.get(mname)
      if (!list) { list = []; byType.set(mname, list) }
      list.push({ trait: trait.name, fnName, info })
      implFunctions.push(fn)
    }
    const missing = [...trait.methods.keys()].filter((n) => !entry.methods.has(n))
    if (missing.length === 1) {
      err(impl.line, impl.col, `impl of trait '${trait.name}' for '${typeKey}' is missing method '${missing[0]}'`)
    } else if (missing.length > 1) {
      err(impl.line, impl.col, `impl of trait '${trait.name}' for '${typeKey}' is missing methods ${missing.map((n) => `'${n}'`).join(', ')}`)
    }
  }

  // Pass 2: check bodies of concrete functions. Generic templates are checked only when a
  // call instantiates them (Mon-omorphisation); their declarations were validated above.
  for (const fn of program.fns) {
    if ((fn.typeParams ?? []).length > 0) continue
    const info = functions.get(fn.name)
    if (!info || info.decl !== fn) continue
    checkFunctionBody(fn, info, resolveType)
  }
  for (const fn of implFunctions) {
    const info = functions.get(fn.name)
    if (!info || info.decl !== fn) continue
    checkFunctionBody(fn, info, resolveType)
  }

  return { functions, errors, constants, instances, context: compiler }
}

// ── scopes ───────────────────────────────────────────────────────────────────────────────────
function lookup(ctx, name) {
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    if (ctx.scopes[i].has(name)) return ctx.scopes[i].get(name)
  }
  return undefined
}

function bind(ctx, name, type) { ctx.scopes[ctx.scopes.length - 1].set(name, type) }
function err(ctx, node, message) { ctx.errors.push(new RomeoError(message, node.line, node.col)) }
function scopeNames(ctx) {
  const names = new Set(ctx.constants.keys())
  for (const scope of ctx.scopes) for (const name of scope.keys()) names.add(name)
  return names
}

function checkBlock(block, ctx, expected) {
  ctx.scopes.push(new Map())
  for (const stmt of block.stmts) checkStmt(stmt, ctx)
  let type = 'void'
  if (block.tail) type = checkExpr(block.tail, ctx, expected)
  ctx.scopes.pop()
  return type
}

function checkStmt(stmt, ctx) {
  switch (stmt.kind) {
    case 'let': {
      let declared = null
      if (stmt.type) declared = ctx.resolveType(stmt.type)
      // The annotation is passed down as an expected type, so constructors such as
      // Option::None or Result::Err can infer their type parameters from it.
      const t = checkExpr(stmt.init, ctx, declared !== null && declared !== 'error' ? declared : undefined)
      if (t === 'void') {
        err(ctx, stmt, `cannot bind '${stmt.name}' to a void expression`)
        bind(ctx, stmt.name, 'error')
        return
      }
      if (declared !== null && !compatible(declared, t)) {
        err(ctx, stmt, `let '${stmt.name}' is declared ${typeName(declared)} but its value has type ${typeName(t)}`)
      }
      const finalType = declared !== null && declared !== 'error' ? declared : t
      if (finalType !== 'error') stmt.varType = finalType
      bind(ctx, stmt.name, finalType)
      return
    }
    case 'assign': {
      const t = lookup(ctx, stmt.name)
      if (t === undefined) {
        err(ctx, stmt, withSuggestion(`unknown variable '${stmt.name}' (declare it with let)`, stmt.name, scopeNames(ctx)))
        return
      }
      const vt = checkExpr(stmt.value, ctx, t !== 'error' ? t : undefined)
      stmt.varType = t
      if (vt === 'void') {
        err(ctx, stmt, `cannot assign a void expression to '${stmt.name}' (via '${stmt.op}')`)
        return
      }
      if (t === 'error' || vt === 'error') return
      if (stmt.op === '=') {
        if (!compatible(t, vt)) err(ctx, stmt, `cannot assign ${typeName(vt)} to '${stmt.name}' of type ${typeName(t)}`)
        return
      }
      const arith = stmt.op[0] // '+', '-', '*', '/', '%'
      const allowed = arith === '+' ? ['i32', 'f64', 'str'] : arith === '%' ? ['i32'] : ['i32', 'f64']
      if (!(sameType(t, vt) && allowed.includes(t))) {
        err(ctx, stmt, `cannot apply '${stmt.op}' to ${typeName(t)} and ${typeName(vt)} (it needs two ${allowed.join(' or ')} values of the same type)`)
      }
      return
    }
    case 'indexAssign': {
      const et = checkExpr(stmt.target, ctx) // also checks the target is an array and the index is i32
      const vt = checkExpr(stmt.value, ctx)
      if (stmt.target.kind === 'index' && stmt.target.target.type === 'str') {
        err(ctx, stmt.target, 'cannot assign to a string index: strings are immutable')
        return
      }
      if (vt === 'void') {
        err(ctx, stmt, 'cannot assign a void expression to an array element')
        return
      }
      if (et === 'error' || vt === 'error') return
      if (!compatible(et, vt)) err(ctx, stmt, `cannot assign ${typeName(vt)} to an array element of type ${typeName(et)}`)
      return
    }
    case 'fieldAssign': {
      const ft = checkExpr(stmt.target, ctx) // checks the target is a field and annotates it
      const vt = checkExpr(stmt.value, ctx)
      if (vt === 'void') {
        err(ctx, stmt, 'cannot assign a void expression to a struct field')
        return
      }
      if (ft === 'error' || vt === 'error') return
      if (!compatible(ft, vt)) err(ctx, stmt, `cannot assign ${typeName(vt)} to field '${stmt.target.name}' of type ${typeName(ft)}`)
      return
    }
    case 'return': {
      ctx.sawReturn = true
      if (stmt.value === null) {
        if (ctx.ret !== 'void') err(ctx, stmt, `fn '${ctx.fn.diagnosticName ?? ctx.fn.name}' must return ${typeName(ctx.ret)}; 'return' needs a value`)
        return
      }
      const t = checkExpr(stmt.value, ctx, ctx.ret !== 'void' ? ctx.ret : undefined)
      if (ctx.ret === 'void') {
        err(ctx, stmt, `fn '${ctx.fn.diagnosticName ?? ctx.fn.name}' returns nothing; remove the value after 'return'`)
      } else if (!compatible(t, ctx.ret)) {
        err(ctx, stmt, `fn '${ctx.fn.diagnosticName ?? ctx.fn.name}' must return ${typeName(ctx.ret)}, found ${typeName(t)}`)
      }
      return
    }
    case 'while': {
      const c = checkExpr(stmt.cond, ctx)
      if (c !== 'bool' && c !== 'error') err(ctx, stmt.cond, `while condition must be bool, found ${typeName(c)}`)
      ctx.loopDepth += 1
      const bt = checkBlock(stmt.body, ctx)
      ctx.loopDepth -= 1
      if (bt !== 'void' && bt !== 'error') {
        err(ctx, stmt.body.tail ?? stmt, `a while body must not produce a value (found ${typeName(bt)})`)
      }
      return
    }
    case 'for': {
      const start = checkExpr(stmt.start, ctx)
      if (start !== 'i32' && start !== 'error') err(ctx, stmt.start, `for loop start must be i32, found ${typeName(start)}`)
      const end = checkExpr(stmt.end, ctx)
      if (end !== 'i32' && end !== 'error') err(ctx, stmt.end, `for loop end must be i32, found ${typeName(end)}`)
      ctx.scopes.push(new Map([[stmt.varName, 'i32']]))
      ctx.loopDepth += 1
      const bt = checkBlock(stmt.body, ctx)
      ctx.loopDepth -= 1
      ctx.scopes.pop()
      if (bt !== 'void' && bt !== 'error') {
        err(ctx, stmt.body.tail ?? stmt, `a for body must not produce a value (found ${typeName(bt)})`)
      }
      return
    }
    case 'forEach': {
      const it = checkExpr(stmt.iterable, ctx)
      let elem = 'error'
      if (it !== 'error') {
        if (isArray(it)) elem = it.elem
        else err(ctx, stmt.iterable, `for-in loop needs an array, found ${typeName(it)}`)
      }
      ctx.scopes.push(new Map([[stmt.varName, elem]]))
      ctx.loopDepth += 1
      const bt = checkBlock(stmt.body, ctx)
      ctx.loopDepth -= 1
      ctx.scopes.pop()
      if (bt !== 'void' && bt !== 'error') {
        err(ctx, stmt.body.tail ?? stmt, `a for-in body must not produce a value (found ${typeName(bt)})`)
      }
      return
    }
    case 'break':
    case 'continue': {
      if (ctx.loopDepth === 0) err(ctx, stmt, `'${stmt.kind}' can only be used inside a while or for loop`)
      return
    }
    case 'expr': {
      const t = checkExpr(stmt.expr, ctx)
      if (t !== 'void' && t !== 'error') {
        err(ctx, stmt.expr, `unused ${typeName(t)} value; only calls, if-expressions and match-expressions can stand alone as statements`)
      }
      return
    }
    default:
      err(ctx, stmt, `internal: unknown statement '${stmt.kind}'`)
  }
}

function useEffect(ctx, effect, callee, node) {
  if (!ctx.needs.has(effect) && !ctx.usedEffects.has(effect)) {
    ctx.usedEffects.set(effect, { callee, line: node.line, col: node.col })
  }
}

// `expected` is an optional type hint used only to infer generic type arguments from
// context (let annotations, return types, assignments, if/match branches, function tails).
// It never converts values or relaxes checking.
function checkExpr(e, ctx, expected) {
  let type = 'error'
  switch (e.kind) {
    case 'int':
      if (e.value > 2147483647) err(ctx, e, `integer literal out of i32 range: ${e.value} (it only fits as -2147483648)`)
      else type = 'i32'
      break
    case 'float': type = 'f64'; break
    case 'str': type = 'str'; break
    case 'bool': type = 'bool'; break
    case 'var': {
      const t = lookup(ctx, e.name)
      if (t !== undefined) {
        type = t
      } else {
        const c = ctx.constants.get(e.name)
        if (c) {
          // Constant folding: replace the reference with a literal node so codegen emits
          // exactly what a hand-written literal would.
          e.kind = c.type === 'i32' ? 'int' : c.type === 'f64' ? 'float' : c.type === 'bool' ? 'bool' : c.type === 'str' ? 'str' : null
          if (e.kind) {
            e.value = c.value
            type = c.type
          } else {
            err(ctx, e, `constant '${e.name}' has type ${typeName(c.type)}, which cannot be used as a value`)
            e.kind = 'var'
          }
        } else {
          err(ctx, e, withSuggestion(`unknown variable '${e.name}'`, e.name, scopeNames(ctx)))
        }
      }
      break
    }
    case 'unary': {
      const t = checkExpr(e.expr, ctx)
      if (e.op === '-') {
        if (t === 'i32' || t === 'f64' || t === 'error') type = t
        else err(ctx, e, `unary '-' expects i32 or f64, found ${typeName(t)}`)
      } else {
        if (t !== 'bool' && t !== 'error') err(ctx, e, `'!' expects bool, found ${typeName(t)}`)
        type = 'bool'
      }
      break
    }
    case 'binary': {
      type = checkBinary(e, ctx)
      break
    }
    case 'call': {
      type = checkCall(e, ctx, expected)
      break
    }
    case 'methodCall': {
      type = checkMethodCall(e, ctx)
      break
    }
    case 'if': {
      const c = checkExpr(e.cond, ctx)
      if (c !== 'bool' && c !== 'error') err(ctx, e.cond, `if condition must be bool, found ${typeName(c)}`)
      const thenType = checkBlock(e.then, ctx, expected)
      let elseType = 'void'
      if (e.else) {
        elseType = e.else.kind === 'if' ? checkExpr(e.else, ctx, expected) : checkBlock(e.else, ctx, expected)
      }
      if (thenType === 'void' && elseType === 'void') {
        type = 'void'
      } else if (thenType === 'void' || elseType === 'void') {
        const at = e.else ?? e
        err(ctx, at, `if branches must both produce a value or both produce nothing (then: ${typeName(thenType)}, else: ${typeName(elseType)})`)
        type = thenType !== 'void' ? thenType : elseType
      } else if (!compatible(thenType, elseType)) {
        err(ctx, e, `if branches have different types: ${typeName(thenType)} and ${typeName(elseType)}`)
        type = thenType
      } else {
        type = thenType === 'error' ? elseType : thenType
      }
      break
    }
    case 'arrayLit': {
      let elem = null
      // An annotated array type gives each element an expected type; so does the type
      // inferred from the first element for the elements that follow it.
      const expectedElem = isArray(expected) ? expected.elem : undefined
      for (const item of e.items) {
        const t = checkExpr(item, ctx, elem !== null && elem !== 'error' ? elem : expectedElem)
        if (t === 'void') {
          err(ctx, item, 'array elements must produce a value, found void')
          continue
        }
        if (elem === null) elem = t
        else if (!compatible(elem, t)) {
          err(ctx, item, `array elements must all have the same type: expected ${typeName(elem)}, found ${typeName(t)}`)
        }
      }
      type = elem === null || elem === 'error' ? 'error' : { kind: 'array', elem, len: e.items.length }
      break
    }
    case 'arrayRepeat': {
      const vt = checkExpr(e.value, ctx)
      let len = e.count
      if (typeof len !== 'number') {
        const c = ctx.constants.get(len.name)
        if (!c) {
          err(ctx, e, `unknown constant '${len.name}' used as a repeat count`)
          type = 'error'
          break
        }
        if (c.type !== 'i32') {
          err(ctx, e, `repeat count '${len.name}' must be an i32 constant, found ${typeName(c.type)}`)
          type = 'error'
          break
        }
        len = c.value
      }
      if (len < 0) {
        err(ctx, e, `array length cannot be negative (${len})`)
        type = 'error'
        break
      }
      if (vt !== 'error' && len * slotSize(vt) > 2147483647) {
        err(ctx, e, `array [${typeName(vt)}; ${len}] is too large (it would need more than 2 GiB of memory)`)
        type = 'error'
        break
      }
      if (vt === 'void') {
        err(ctx, e.value, 'array elements must produce a value, found void')
        type = 'error'
        break
      }
      e.len = len
      type = vt === 'error' ? 'error' : { kind: 'array', elem: vt, len }
      break
    }
    case 'index': {
      const tt = checkExpr(e.target, ctx)
      const it = checkExpr(e.index, ctx)
      if (tt === 'str') {
        // s[i] is the i-th *byte* (0..255) as i32, bounds-checked at runtime.
        if (it !== 'i32' && it !== 'error') err(ctx, e.index, `string index must be i32, found ${typeName(it)}`)
        type = 'i32'
      } else if (isArray(tt)) {
        if (it !== 'i32' && it !== 'error') err(ctx, e.index, `array index must be i32, found ${typeName(it)}`)
        type = tt.elem
      } else {
        if (it !== 'i32' && it !== 'error') err(ctx, e.index, `array index must be i32, found ${typeName(it)}`)
        if (tt !== 'error') err(ctx, e, `cannot index a value of type ${typeName(tt)} (only arrays and strings can be indexed)`)
        type = 'error'
      }
      break
    }
    case 'structLit': {
      if (e.structName === 'DenseBuffer') {
        err(ctx, e, 'DenseBuffer is opaque; use dense_alloc')
        for (const item of e.fields) checkExpr(item.value, ctx)
        type = 'error'
        break
      }
      const concrete = ctx.types.get(e.structName)
      const tmpl = concrete ? null : ctx.genericTypes?.get(e.structName)
      if (!concrete && !tmpl) {
        err(ctx, e, withSuggestion(`unknown type '${e.structName}'`, e.structName, [...ctx.types.keys(), ...(ctx.genericTypes?.keys() ?? [])]))
        for (const item of e.fields) checkExpr(item.value, ctx)
        type = 'error'
        break
      }
      if (tmpl) {
        if (tmpl.kind !== 'struct') {
          err(ctx, e, `'${e.structName}' is an enum, not a struct; construct it with ${e.structName}::Variant(...)`)
          for (const item of e.fields) checkExpr(item.value, ctx)
          type = 'error'
          break
        }
        // Infer the type arguments from the field values, then build the concrete type.
        // When the expected type is already a concrete instantiation of this struct, its
        // field types act as expected types for field values (e.g. Option::None fields).
        const expStruct = expected && typeof expected === 'object' && expected.kind === 'struct' && expected.baseName === tmpl.name && Array.isArray(expected.typeArgs) && expected.typeArgs.length === tmpl.typeParams.length ? expected : null
        const fieldTypes = new Map()
        const seenFields = new Set()
        for (const item of e.fields) {
          const expField = expStruct ? expStruct.fieldMap.get(item.name) : null
          const vt = checkExpr(item.value, ctx, expField ? expField.type : undefined)
          if (seenFields.has(item.name)) {
            err(ctx, item, `duplicate field '${item.name}' in '${tmpl.name}' literal`)
            continue
          }
          seenFields.add(item.name)
          const rawField = tmpl.def.fields.find((f) => f.name === item.name)
          if (!rawField) {
            err(ctx, item, withSuggestion(`struct '${tmpl.name}' has no field '${item.name}'`, item.name, tmpl.def.fields.map((f) => f.name)))
            continue
          }
          fieldTypes.set(item.name, { raw: rawField.type, vt, item })
        }
        const missing = tmpl.def.fields.filter((f) => !seenFields.has(f.name)).map((f) => f.name)
        if (missing.length === 1) err(ctx, e, `missing field '${missing[0]}' in '${tmpl.name}' literal`)
        else if (missing.length > 1) err(ctx, e, `missing fields ${missing.map((n) => `'${n}'`).join(', ')} in '${tmpl.name}' literal`)
        const bindings = new Map()
        let ok = missing.length === 0
        for (const [fname, f] of fieldTypes) {
          if (f.vt === 'void') { err(ctx, f.item, `field '${fname}' of '${tmpl.name}' must produce a value, found void`); ok = false; continue }
          if (f.vt === 'error') { ok = false; continue }
          if (!ctx.unifyRaw(f.raw, f.vt, bindings, tmpl.typeParamNames)) {
            ok = false
            err(ctx, f.item, `field '${fname}' of '${tmpl.name}' must be ${ctx.rawTypeName(f.raw, bindings)}, found ${typeName(f.vt)}`)
          }
        }
        if (expStruct) {
          for (let i = 0; i < tmpl.typeParams.length; i++) {
            if (!bindings.has(tmpl.typeParams[i].name)) bindings.set(tmpl.typeParams[i].name, expStruct.typeArgs[i])
          }
        }
        for (const tp of tmpl.typeParams) {
          if (!bindings.has(tp.name)) {
            ok = false
            err(ctx, e, `cannot infer type parameter '${tp.name}' for '${tmpl.name}' literal`)
          }
        }
        if (!ok) { type = 'error'; break }
        const info = ctx.instantiateType(tmpl, tmpl.typeParams.map((tp) => bindings.get(tp.name)), e)
        if (info === 'error') { type = 'error'; break }
        for (const item of e.fields) {
          const field = info.fieldMap.get(item.name)
          if (!field) continue
          item.field = field
          const vt = item.value.type
          if (vt !== 'void' && vt !== 'error' && !compatible(field.type, vt)) {
            err(ctx, item, `field '${item.name}' of '${tmpl.name}' must be ${typeName(field.type)}, found ${typeName(vt)}`)
          }
        }
        type = info
        break
      }
      const info = concrete
      if (!isStruct(info)) {
        err(ctx, e, `'${e.structName}' is an enum, not a struct; construct it with ${e.structName}::Variant(...)`)
        for (const item of e.fields) checkExpr(item.value, ctx)
        type = 'error'
        break
      }
      const seen = new Set()
      for (const item of e.fields) {
        const field = info.fieldMap.get(item.name)
        const vt = checkExpr(item.value, ctx, field ? field.type : undefined)
        if (!field) {
          err(ctx, item, withSuggestion(`struct '${info.name}' has no field '${item.name}'`, item.name, info.fieldMap.keys()))
          continue
        }
        if (seen.has(item.name)) {
          err(ctx, item, `duplicate field '${item.name}' in '${info.name}' literal`)
          continue
        }
        seen.add(item.name)
        item.field = field
        if (vt === 'void') {
          err(ctx, item, `field '${item.name}' of '${info.name}' must produce a value, found void`)
        } else if (!compatible(field.type, vt)) {
          err(ctx, item, `field '${item.name}' of '${info.name}' must be ${typeName(field.type)}, found ${typeName(vt)}`)
        }
      }
      const missing = info.fields.filter((f) => !seen.has(f.name)).map((f) => f.name)
      if (missing.length === 1) {
        err(ctx, e, `missing field '${missing[0]}' in '${info.name}' literal`)
      } else if (missing.length > 1) {
        err(ctx, e, `missing fields ${missing.map((n) => `'${n}'`).join(', ')} in '${info.name}' literal`)
      }
      type = info
      break
    }
    case 'field': {
      const tt = checkExpr(e.target, ctx)
      if (tt === 'error') {
        type = 'error'
        break
      }
      if (tt?.baseName === 'DenseBuffer') {
        err(ctx, e, 'DenseBuffer is opaque; use dense_get, dense_set or dense_capacity')
        type = 'error'
        break
      }
      if (!isStruct(tt)) {
        err(ctx, e, `cannot access field '${e.name}' on a value of type ${typeName(tt)} (only structs have fields)`)
        type = 'error'
        break
      }
      const field = tt.fieldMap.get(e.name)
      if (!field) {
        err(ctx, e, withSuggestion(`struct '${tt.name}' has no field '${e.name}'`, e.name, tt.fieldMap.keys()))
        type = 'error'
        break
      }
      e.field = field
      type = field.type
      break
    }
    case 'enumCtor': {
      const argTypes = e.args.map((a) => checkExpr(a, ctx))
      let info = ctx.types.get(e.enumName)
      const tmpl = info ? null : ctx.genericTypes?.get(e.enumName)
      if (!info && !tmpl) {
        err(ctx, e, withSuggestion(`unknown enum '${e.enumName}'`, e.enumName, [...ctx.types.keys(), ...(ctx.genericTypes?.keys() ?? [])]))
        type = 'error'
        break
      }
      if (tmpl) {
        if (tmpl.kind !== 'enum') {
          err(ctx, e, `'${e.enumName}' is a struct, not an enum; construct it with ${e.enumName} { ... }`)
          type = 'error'
          break
        }
        if (e.explicitArgs) {
          // Generic enum with explicit type arguments: Option::<i32>::None
          if (e.explicitArgs.length !== tmpl.typeParams.length) {
            err(ctx, e, `type '${tmpl.name}' expects ${tmpl.typeParams.length} type argument${tmpl.typeParams.length === 1 ? '' : 's'}, found ${e.explicitArgs.length}`)
            type = 'error'
            break
          }
          const targs = e.explicitArgs.map((raw) => ctx.resolveType(raw))
          if (targs.some((t) => t === 'error')) { type = 'error'; break }
          info = ctx.instantiateType(tmpl, targs, e)
          if (info === 'error') { type = 'error'; break }
        } else {
          // Without explicit type arguments, infer them from the variant payload.
          const rawVariant = tmpl.def.variants.find((v) => v.name === e.variant)
          if (!rawVariant) {
            err(ctx, e, `enum '${tmpl.name}' has no variant '${e.variant}'`)
            type = 'error'
            break
          }
          const bindings = new Map()
          let ok = true
          const need = rawVariant.fields.length
          if (argTypes.length !== need) {
            err(ctx, e, `variant '${rawVariant.name}' of enum '${tmpl.name}' expects ${need} value${need === 1 ? '' : 's'}, found ${argTypes.length}`)
            ok = false
          }
          const count = Math.min(argTypes.length, need)
          for (let i = 0; i < count; i++) {
            if (argTypes[i] === 'error') { ok = false; continue }
            if (!ctx.unifyRaw(rawVariant.fields[i], argTypes[i], bindings, tmpl.typeParamNames)) {
              ok = false
              err(ctx, e.args[i], `argument ${i + 1} of ${tmpl.name}::${rawVariant.name} must be ${ctx.rawTypeName(rawVariant.fields[i], bindings)}, found ${typeName(argTypes[i])}`)
            }
          }
          // Fall back to the expected type (from a let annotation, return type, field,
          // branch, ...) for type parameters the payload does not mention.
          const exp = expected && typeof expected === 'object' && expected.kind === 'enum' && expected.baseName === tmpl.name && Array.isArray(expected.typeArgs) && expected.typeArgs.length === tmpl.typeParams.length ? expected : null
          if (exp) {
            for (let i = 0; i < tmpl.typeParams.length; i++) {
              if (!bindings.has(tmpl.typeParams[i].name)) bindings.set(tmpl.typeParams[i].name, exp.typeArgs[i])
            }
          }
          for (const tp of tmpl.typeParams) {
            if (!bindings.has(tp.name)) {
              ok = false
              err(ctx, e, `cannot infer type parameter '${tp.name}' for '${tmpl.name}::${e.variant}'; add a type annotation or write ${tmpl.name}::<...>::${e.variant}`)
            }
          }
          if (!ok) { type = 'error'; break }
          info = ctx.instantiateType(tmpl, tmpl.typeParams.map((tp) => bindings.get(tp.name)), e)
          if (info === 'error') { type = 'error'; break }
        }
      } else if (e.explicitArgs) {
        err(ctx, e, `'${e.enumName}' is not generic and takes no type arguments`)
        type = 'error'
        break
      }
      if (!isEnum(info)) {
        err(ctx, e, `'${e.enumName}' is a struct, not an enum; construct it with ${e.enumName} { ... }`)
        type = 'error'
        break
      }
      const variant = info.variantMap.get(e.variant)
      if (!variant) {
        err(ctx, e, `enum '${info.name}' has no variant '${e.variant}'`)
        type = info
        break
      }
      e.enumType = info
      e.variant = variant
      const n = variant.fields.length
      if (e.args.length !== n) {
        err(ctx, e, `variant '${variant.name}' of enum '${info.name}' expects ${n} value${n === 1 ? '' : 's'}, found ${e.args.length}`)
      }
      const count = Math.min(e.args.length, n)
      for (let i = 0; i < count; i++) {
        if (!compatible(variant.fields[i], argTypes[i])) {
          err(ctx, e.args[i], `argument ${i + 1} of ${info.name}::${variant.name} must be ${typeName(variant.fields[i])}, found ${typeName(argTypes[i])}`)
        }
      }
      type = info
      break
    }
    case 'block': {
      type = checkBlock(e, ctx, expected)
      break
    }
    case 'match': {
      type = checkMatch(e, ctx, expected)
      break
    }
    case 'cast': {
      const from = checkExpr(e.expr, ctx)
      const to = ctx.resolveType(e.toType)
      if (to === 'error') { type = 'error'; break }
      if (from === 'error') { type = to; break }
      if (from === to && SCALARS.includes(from)) {
        type = to
      } else if ((from === 'i32' && to === 'f64') || (from === 'f64' && to === 'i32')) {
        type = to
      } else {
        err(ctx, e, `cannot cast ${typeName(from)} to ${typeName(to)} (allowed: i32 <-> f64, or a scalar to itself)`)
        type = 'error'
      }
      break
    }
    default:
      err(ctx, e, `internal: unknown expression '${e.kind}'`)
  }
  e.type = type
  return type
}

// ── match checking ───────────────────────────────────────────────────────────────────────────
// Patterns: wildcard '_', binding IDENT, scalar literals, and Enum::Variant(subpatterns...).
// Exhaustiveness is deliberately simple and checkable:
//   * a top-level wildcard or binding covers everything;
//   * an enum needs an arm for every variant, and an arm only covers a variant when all of
//     its subpatterns are irrefutable (wildcard/binding, or a nested enum of those);
//   * a bool needs arms for true and false;
//   * every other type needs a wildcard or binding arm.
// Arms are tried in source order; there is no unreachable-arm diagnostic.
function checkMatch(e, ctx, expected) {
  const st = checkExpr(e.scrutinee, ctx)
  if (st === 'void') err(ctx, e.scrutinee, 'cannot match on a void expression')
  let common = null
  let sawArm = false
  let coveredAll = false
  const coveredVariants = new Set()
  const coveredBool = new Set()

  for (const arm of e.arms) {
    sawArm = true
    ctx.scopes.push(new Map())
    const bindings = new Map()
    const cov = checkPattern(arm.pattern, st, ctx, bindings)
    for (const [name, t] of bindings) ctx.scopes[ctx.scopes.length - 1].set(name, t)
    const t = checkExpr(arm.body, ctx, expected)
    ctx.scopes.pop()
    arm.type = t

    if (cov.all) coveredAll = true
    if (cov.bool !== null) coveredBool.add(cov.bool)
    if (cov.variant !== null && cov.enumMatches && cov.subpatternsIrrefutable) coveredVariants.add(cov.variant.tag)

    if (t === 'error') continue
    if (common === null) {
      common = t
    } else if (common === 'void' || t === 'void') {
      if (!(common === 'void' && t === 'void')) {
        err(ctx, arm.body, `match arms must all produce a value or all produce nothing (first arm: ${typeName(common)}, this arm: ${typeName(t)})`)
      }
    } else if (!compatible(common, t)) {
      err(ctx, arm.body, `match arms have different types: ${typeName(common)} and ${typeName(t)}`)
    }
  }

  if (st !== 'error') {
    let message = null
    if (!coveredAll) {
      if (isEnum(st)) {
        const missing = st.variants.filter((v) => !coveredVariants.has(v.tag)).map((v) => v.name)
        if (missing.length > 0) message = `match on ${st.name} is not exhaustive; missing: ${missing.join(', ')}`
      } else if (st === 'bool') {
        const missing = []
        if (!coveredBool.has(true)) missing.push('true')
        if (!coveredBool.has(false)) missing.push('false')
        if (missing.length > 0) message = `match on bool is not exhaustive; missing: ${missing.join(', ')}`
      } else {
        message = `match on ${typeName(st)} is not exhaustive; add a wildcard arm '_ => ...'`
      }
    }
    if (message) err(ctx, e, message)
  }

  if (!sawArm) return 'error'
  return common === null ? 'error' : common
}

// Returns coverage facts about this pattern for the enclosing arm:
//   all                    - an irrefutable top-level pattern (wildcard/binding)
//   irrefutable            - the whole pattern matches every value of its type: only
//                            wildcard/binding (an enum constructor always selects one variant)
//   subpatternsIrrefutable - for an Enum::Variant pattern: right arity and every subpattern
//                            is irrefutable (wildcard/binding only), so the arm covers the
//                            whole top-level variant
//   bool                   - true/false for a bool literal pattern (else null)
//   variant                - enum variant for an Enum::Variant pattern (else null)
//   enumMatches            - whether that enum is the type being matched
// Bindings are accumulated into `bindings` (duplicates are errors).
function checkPattern(pat, expected, ctx, bindings) {
  const cov = { all: false, irrefutable: false, subpatternsIrrefutable: false, bool: null, variant: null, enumMatches: false }
  switch (pat.kind) {
    case 'wildcard':
      pat.type = expected
      cov.all = true
      cov.irrefutable = true
      return cov
    case 'bind':
      if (bindings.has(pat.name)) {
        err(ctx, pat, `duplicate binding '${pat.name}' in match pattern`)
      } else {
        bindings.set(pat.name, expected)
      }
      pat.type = expected
      cov.all = true
      cov.irrefutable = true
      return cov
    case 'int':
    case 'float':
    case 'str':
    case 'bool': {
      const pt = pat.kind === 'int' ? 'i32' : pat.kind === 'float' ? 'f64' : pat.kind
      const ok = expected === 'error' || expected === pt
      if (expected !== 'error' && !ok) {
        err(ctx, pat, `match pattern has type ${pt}, but the value being matched has type ${typeName(expected)}`)
      }
      pat.type = ok ? pt : (expected === 'error' ? pt : expected)
      if (pat.kind === 'bool' && ok) cov.bool = pat.value
      return cov
    }
    case 'enum': {
      let shell = ctx.types.get(pat.enumName)
      pat.type = expected
      if (!shell) {
        const tmpl = ctx.genericTypes?.get(pat.enumName)
        if (tmpl) {
          if (expected === 'error') {
            for (const sub of pat.args) checkPattern(sub, 'error', ctx, bindings)
            return cov
          }
          if (tmpl.kind === 'enum' && expected && typeof expected === 'object' && expected.kind === 'enum' && expected.baseName === pat.enumName) {
            shell = expected // generic enum pattern: the concrete type comes from the matched value
          } else {
            err(ctx, pat, `enum pattern '${pat.enumName}::${pat.variant}' needs a value of type ${pat.enumName}<...>, but the value being matched has type ${typeName(expected)}`)
            for (const sub of pat.args) checkPattern(sub, 'error', ctx, bindings)
            return cov
          }
        }
      }
      if (!shell) {
        err(ctx, pat, withSuggestion(`unknown enum '${pat.enumName}' in match pattern`, pat.enumName, [...ctx.types.keys(), ...(ctx.genericTypes?.keys() ?? [])]))
        for (const sub of pat.args) checkPattern(sub, 'error', ctx, bindings)
        return cov
      }
      if (!isEnum(shell)) {
        err(ctx, pat, `'${pat.enumName}' is a struct, not an enum; enum patterns use Enum::Variant(...)`)
        for (const sub of pat.args) checkPattern(sub, 'error', ctx, bindings)
        return cov
      }
      const variant = shell.variantMap.get(pat.variant)
      if (!variant) {
        err(ctx, pat, `enum '${shell.name}' has no variant '${pat.variant}'`)
        for (const sub of pat.args) checkPattern(sub, 'error', ctx, bindings)
        return cov
      }
      pat.enumType = shell
      pat.variant = variant
      pat.type = shell
      const matches = expected !== 'error' && sameType(shell, expected)
      if (expected !== 'error' && !matches) {
        err(ctx, pat, `match pattern has type ${shell.name}, but the value being matched has type ${typeName(expected)}`)
      }
      const n = variant.fields.length
      if (pat.args.length !== n) {
        err(ctx, pat, `variant '${variant.name}' of enum '${shell.name}' expects ${n} value${n === 1 ? '' : 's'}, found ${pat.args.length}`)
      }
      let allIrr = pat.args.length === n
      for (let i = 0; i < pat.args.length; i++) {
        const subExpected = i < n ? variant.fields[i] : 'error'
        const sub = checkPattern(pat.args[i], subExpected, ctx, bindings)
        if (!sub.irrefutable) allIrr = false
      }
      cov.variant = variant
      cov.enumMatches = matches
      cov.subpatternsIrrefutable = allIrr
      return cov
    }
    default:
      err(ctx, pat, `internal: unknown pattern '${pat.kind}'`)
      return cov
  }
}

function checkBinary(e, ctx) {
  const l = checkExpr(e.left, ctx)
  const r = checkExpr(e.right, ctx)
  const bad = (want) => {
    err(ctx, e, `operator '${e.op}' expects ${want}, found ${typeName(l)} and ${typeName(r)}`)
    return 'error'
  }
  if (e.op === '+') {
    if (l === 'str' && r === 'str') return 'str'
    if (l === 'f64' && r === 'f64') return 'f64'
    if ((l === 'i32' && r === 'i32') || l === 'error' || r === 'error') return l === 'error' ? r : 'i32'
    return bad('two i32, two f64 or two str')
  }
  if (e.op === '-' || e.op === '*' || e.op === '/') {
    if (l === 'i32' && r === 'i32') return 'i32'
    if (l === 'f64' && r === 'f64') return 'f64'
    if (l === 'error' || r === 'error') return 'error'
    return bad(`two ${typeName(l)} operands of the same type (i32 or f64)`)
  }
  if (e.op === '%') {
    if (l === 'i32' && r === 'i32') return 'i32'
    if (l === 'error' || r === 'error') return 'error'
    return bad('two i32 operands')
  }
  if (CMP.has(e.op)) {
    if ((l === 'i32' && r === 'i32') || (l === 'f64' && r === 'f64') || (l === 'str' && r === 'str')) return 'bool'
    if (l === 'error' || r === 'error') return 'bool'
    return bad('two i32, two f64 or two str operands')
  }
  if (EQ.has(e.op)) {
    if (sameType(l, r) && SCALARS.includes(l)) return 'bool'
    if (l === 'error' || r === 'error') return 'bool'
    if (isArray(l) || isArray(r)) {
      err(ctx, e, `operator '${e.op}' cannot compare arrays (element-wise equality is not implemented yet)`)
      return 'bool'
    }
    if (isStruct(l) || isStruct(r)) {
      err(ctx, e, `operator '${e.op}' cannot compare structs (field-wise equality is not implemented yet)`)
      return 'bool'
    }
    if (isEnum(l) || isEnum(r)) {
      err(ctx, e, `operator '${e.op}' cannot compare enums (structural equality is not implemented yet)`)
      return 'bool'
    }
    return bad('two operands of the same type (i32, f64, bool or str)')
  }
  if (LOGIC.has(e.op)) {
    if ((l === 'bool' && r === 'bool') || l === 'error' || r === 'error') return 'bool'
    return bad('two bool operands')
  }
  return bad('valid operands')
}

// Method call `recv.name(args...)`: resolved at compile time to the single impl of a
// trait for the receiver's type, then rewritten to an ordinary call whose first argument
// is the receiver. Ambiguous names (two traits with the same method on one type) are
// rejected instead of picking one silently.
function checkMethodCall(e, ctx) {
  const recvType = checkExpr(e.target, ctx)
  if (recvType === 'error') {
    for (const a of e.args) checkExpr(a, ctx)
    return 'error'
  }
  const typeKey = typeName(recvType)
  const candidates = findMethodCandidates(ctx.implsByType, typeKey, e.name)
  if (!candidates || candidates.length === 0) {
    for (const a of e.args) checkExpr(a, ctx)
    const names = methodNamesForType(ctx.implsByType, typeKey)
    err(ctx, e, withSuggestion(`type '${typeKey}' has no method '${e.name}'`, e.name, names))
    return 'error'
  }
  if (candidates.length > 1) {
    for (const a of e.args) checkExpr(a, ctx)
    err(ctx, e, `method '${e.name}' is ambiguous for type '${typeKey}'; implemented by traits ${candidates.map((c) => `'${c.trait}'`).join(' and ')}`)
    return 'error'
  }
  const chosen = candidates[0]
  const info = chosen.info
  const n = info.params.length - 1
  if (e.args.length !== n) {
    err(ctx, e, `method '${e.name}' expects ${n} argument${n === 1 ? '' : 's'} besides self, found ${e.args.length}`)
  }
  const count = Math.min(e.args.length, n)
  for (let i = 0; i < count; i++) {
    const expected = info.params[i + 1] !== 'error' ? info.params[i + 1] : undefined
    const at = checkExpr(e.args[i], ctx, expected)
    if (!compatible(at, info.params[i + 1])) {
      err(ctx, e.args[i], `argument ${i + 1} of method '${e.name}' must be ${typeName(info.params[i + 1])}, found ${typeName(at)}`)
    }
  }
  for (let i = count; i < e.args.length; i++) checkExpr(e.args[i], ctx)
  for (const effect of info.needs) useEffect(ctx, effect, `${chosen.trait}.${e.name}`, e)
  // Lower the method call to a direct function call: receiver first.
  const receiver = e.target
  e.kind = 'call'
  e.name = info.name
  e.args = [receiver, ...e.args]
  delete e.target
  return info.ret
}

function checkCall(e, ctx, expected) {
  // Builtins ---------------------------------------------------------------
  if (DENSE_BUILTINS.has(e.name)) {
    const arity = { dense_alloc: 2, dense_get: 2, dense_set: 3, dense_capacity: 1 }[e.name]
    const args = e.args.map(a => checkExpr(a, ctx))
    if (args.length !== arity) err(ctx, e, e.name + ' expects ' + arity + ' arguments')
    if (e.name === 'dense_alloc') {
      if (!args[0] || args[0] === 'void' || args[0] === 'error') return 'error'
      if (args[1] !== 'i32' && args[1] !== 'error') err(ctx, e, 'dense_alloc capacity must be i32')
      e.bufferType = ctx.instantiateType(ctx.genericTypes.get('DenseBuffer'), [args[0]], e)
      return e.bufferType
    }
    const buffer = args[0]
    if (buffer?.baseName !== 'DenseBuffer') {
      if (buffer !== 'error') err(ctx, e, e.name + ' expects a DenseBuffer')
      return 'error'
    }
    e.bufferType = buffer
    if (e.name !== 'dense_capacity' && args[1] !== 'i32' && args[1] !== 'error')
      err(ctx, e, e.name + ' index must be i32')
    if (e.name === 'dense_set' && !compatible(args[2], buffer.typeArgs[0]))
      err(ctx, e, 'dense_set value must be ' + typeName(buffer.typeArgs[0]))
    return e.name === 'dense_get' ? buffer.typeArgs[0] : e.name === 'dense_capacity' ? 'i32' : 'void'
  }
  if (e.name === 'json_get') {
    if (e.args.length !== 2) err(ctx, e, 'json_get expects 2 arguments')
    for (const arg of e.args) {
      const type = checkExpr(arg, ctx)
      if (type !== 'str' && type !== 'error') err(ctx, arg, 'json_get expects str arguments')
    }
    return 'str'
  }
  if (['parse_i32', 'parse_f64', 'parse_bool', 'json_quote', 'json_unquote'].includes(e.name)) {
    if (e.args.length !== 1) err(ctx, e, e.name + ' expects 1 argument')
    for (const arg of e.args) {
      const type = checkExpr(arg, ctx)
      if (type !== 'str' && type !== 'error') err(ctx, arg, e.name + ' expects str')
    }
    return e.name === 'parse_i32' ? 'i32' : e.name === 'parse_f64' ? 'f64' : e.name === 'parse_bool' ? 'bool' : 'str'
  }
  if (e.name === 'host_call') {
    const types = e.args.map(a => checkExpr(a, ctx))
    if (types.length !== 2) err(ctx, e, 'host_call expects 2 arguments')
    for (let i = 0; i < types.length; i++) {
      if (types[i] !== 'str' && types[i] !== 'error') err(ctx, e.args[i], 'host_call arguments must be str')
    }
    useEffect(ctx, 'Host', 'host_call', e)
    return 'str'
  }
  if (Object.hasOwn(KERNEL_API, e.name)) {
    if (e.args.length !== KERNEL_API[e.name]) err(ctx, e, e.name + ' expects ' + KERNEL_API[e.name] + ' arguments')
    for (const arg of e.args) {
      const t = checkExpr(arg, ctx)
      if (t !== 'i32' && t !== 'error') err(ctx, arg, e.name + ' expects i32')
    }
    useEffect(ctx, 'Kernel', e.name, e)
    return 'i32'
  }
  if (e.name === 'read_key' || e.name === 'write_char' || e.name === 'poll_key') {
    const expected = e.name === 'write_char' ? 1 : 0
    if (e.args.length !== expected) err(ctx, e, e.name + ' expects ' + expected + ' arguments')
    for (const arg of e.args) {
      const t = checkExpr(arg, ctx)
      if (t !== 'i32' && t !== 'error') err(ctx, arg, e.name + ' expects i32')
    }
    useEffect(ctx, 'Stdio', e.name, e)
    return e.name === 'write_char' ? 'void' : 'i32'
  }
  if (e.name === 'read_source') {
    if (e.args.length) err(ctx, e, 'read_source expects no arguments')
    for (const arg of e.args) checkExpr(arg, ctx)
    useEffect(ctx, 'Stdio', 'read_source', e)
    return 'str'
  }
  if (e.name === 'print') {
    if (e.args.length !== 1) {
      err(ctx, e, `print expects 1 argument, found ${e.args.length}`)
      for (const a of e.args) checkExpr(a, ctx)
      return 'void'
    }
    const t = checkExpr(e.args[0], ctx)
    if (!PRINTABLE.has(t) && t !== 'error') {
      err(ctx, e.args[0], `print expects i32, f64, bool or str, found ${typeName(t)}`)
    }
    useEffect(ctx, 'Stdio', 'print', e)
    return 'void'
  }
  if (e.name === 'len') {
    if (e.args.length !== 1) {
      err(ctx, e, `len expects 1 argument, found ${e.args.length}`)
      for (const a of e.args) checkExpr(a, ctx)
      return 'i32'
    }
    const t = checkExpr(e.args[0], ctx)
    if (t !== 'str' && t !== 'error' && !isArray(t)) {
      err(ctx, e.args[0], `len expects str or an array, found ${typeName(t)}`)
    }
    return 'i32'
  }
  if (e.name === 'to_str') {
    if (e.args.length !== 1) {
      err(ctx, e, `to_str expects 1 argument, found ${e.args.length}`)
      for (const a of e.args) checkExpr(a, ctx)
      return 'str'
    }
    const t = checkExpr(e.args[0], ctx)
    if (t !== 'error' && !PRINTABLE.has(t)) {
      err(ctx, e.args[0], `to_str expects i32, f64, bool or str, found ${typeName(t)}`)
    }
    return 'str'
  }

  if (Object.prototype.hasOwnProperty.call(STRING_PAIR_BUILTINS, e.name)) {
    const ret = STRING_PAIR_BUILTINS[e.name]
    if (e.args.length !== 2) {
      err(ctx, e, `${e.name} expects 2 arguments, found ${e.args.length}`)
      for (const a of e.args) checkExpr(a, ctx)
      return ret
    }
    const a0 = checkExpr(e.args[0], ctx)
    const a1 = checkExpr(e.args[1], ctx)
    if (a0 !== 'str' && a0 !== 'error') err(ctx, e.args[0], `argument 1 of '${e.name}' must be str, found ${typeName(a0)}`)
    if (a1 !== 'str' && a1 !== 'error') err(ctx, e.args[1], `argument 2 of '${e.name}' must be str, found ${typeName(a1)}`)
    return ret
  }
  if (e.name === 'slice') {
    if (e.args.length !== 3) {
      err(ctx, e, `slice expects 3 arguments, found ${e.args.length}`)
      for (const a of e.args) checkExpr(a, ctx)
      return 'str'
    }
    const a0 = checkExpr(e.args[0], ctx)
    const a1 = checkExpr(e.args[1], ctx)
    const a2 = checkExpr(e.args[2], ctx)
    if (a0 !== 'str' && a0 !== 'error') err(ctx, e.args[0], `argument 1 of 'slice' must be str, found ${typeName(a0)}`)
    if (a1 !== 'i32' && a1 !== 'error') err(ctx, e.args[1], `argument 2 of 'slice' must be i32, found ${typeName(a1)}`)
    if (a2 !== 'i32' && a2 !== 'error') err(ctx, e.args[2], `argument 3 of 'slice' must be i32, found ${typeName(a2)}`)
    return 'str'
  }

  // Generic functions (monomorphised) --------------------------------------
  const template = ctx.genericTemplates.get(e.name)
  if (template) {
    const n = template.decl.params.length
    if (e.args.length !== n) {
      err(ctx, e, `fn '${e.name}' expects ${n} argument${n === 1 ? '' : 's'}, found ${e.args.length}`)
    }
    const argTypes = e.args.map((a) => checkExpr(a, ctx))
    const count = Math.min(e.args.length, n)
    const bindings = new Map()
    let ok = e.args.length === n
    for (let i = 0; i < count; i++) {
      const raw = template.decl.params[i].type
      const actual = argTypes[i]
      if (actual === 'error') { ok = false; continue }
      if (!ctx.unifyRaw(raw, actual, bindings, template.typeParamNames)) {
        ok = false
        err(ctx, e.args[i], `argument ${i + 1} of '${e.name}' must be ${ctx.rawTypeName(raw, bindings)}, found ${typeName(actual)}`)
      }
    }
    if (ok) {
      for (const tp of template.typeParams) {
        if (!bindings.has(tp.name) && expected !== undefined && template.decl.ret) {
          ctx.unifyRaw(template.decl.ret, expected, bindings, template.typeParamNames)
        }
      }
      for (const tp of template.typeParams) {
        if (!bindings.has(tp.name)) {
          ok = false
          err(ctx, e, `cannot infer type parameter '${tp.name}' for call to '${e.name}'`)
        }
      }
    }
    if (!ok) return 'error'
    if (!ctx.checkBounds(template, bindings, e)) return 'error'
    const inst = ctx.instantiate(template, bindings, e)
    if (!inst) return 'error'
    e.name = inst.name
    e.baseName = template.name
    for (const effect of inst.needs) useEffect(ctx, effect, template.name, e)
    return inst.ret
  }

  // User functions ---------------------------------------------------------
  const info = ctx.functions.get(e.name)
  if (!info) {
    const known = [...BUILTINS, ...ctx.genericTemplates.keys()]
    for (const fname of ctx.functions.keys()) if (!fname.includes('<')) known.push(fname)
    err(ctx, e, withSuggestion(`unknown function '${e.name}'`, e.name, known))
    for (const a of e.args) checkExpr(a, ctx)
    return 'error'
  }
  if (e.args.length !== info.params.length) {
    err(ctx, e, `fn '${e.name}' expects ${info.params.length} argument${info.params.length === 1 ? '' : 's'}, found ${e.args.length}`)
  }
  const count = Math.min(e.args.length, info.params.length)
  for (let i = 0; i < count; i++) {
    const at = checkExpr(e.args[i], ctx)
    if (!compatible(at, info.params[i])) {
      err(ctx, e.args[i], `argument ${i + 1} of '${e.name}' must be ${typeName(info.params[i])}, found ${typeName(at)}`)
    }
  }
  for (let i = count; i < e.args.length; i++) checkExpr(e.args[i], ctx)
  for (const effect of info.needs) useEffect(ctx, effect, e.name, e)
  return info.ret
}
