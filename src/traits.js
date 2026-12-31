// Trait resolution helpers (pure lookup; no checking, no diagnostics).
// Input: trait/impl indexes built by the checker's declaration stage.
// Output: candidate list or mangled internal method name.
import { typeName } from './types.js'

export const implKey = (traitName, typeKey) => `${traitName}\u0000${typeKey}`

export function findMethodCandidates(implsByType, typeKey, methodName) {
  const byType = implsByType.get(typeKey)
  if (!byType) return []
  return byType.get(methodName) ?? []
}

export function methodNamesForType(implsByType, typeKey) {
  const byType = implsByType.get(typeKey)
  return byType ? [...byType.keys()] : []
}

export const mangleMethodName = (traitName, typeKey, methodName) => `$${traitName}$${typeKey}$${methodName}`

export function hasImpl(impls, traitName, type) {
  return impls.has(implKey(traitName, typeName(type)))
}
