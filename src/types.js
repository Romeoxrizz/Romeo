// Romeo type representation and pure type helpers (stage: type model).
// Inputs: none (pure functions). Outputs: type predicates and comparisons.
// Invariant: type objects are immutable after layout; nominal types compare by name.

export const SCALARS = ['i32', 'f64', 'bool', 'str']

export const isArray = (t) => typeof t === 'object' && t !== null && t.kind === 'array'
export const isStruct = (t) => typeof t === 'object' && t !== null && t.kind === 'struct'
export const isEnum = (t) => typeof t === 'object' && t !== null && t.kind === 'enum'

export function typeName(t) {
  if (isArray(t)) return `[${typeName(t.elem)}; ${t.len}]`
  if (isStruct(t) || isEnum(t)) return t.name
  return String(t)
}

export function sameType(a, b) {
  if (a === b) return true
  if (isArray(a) && isArray(b)) return a.len === b.len && sameType(a.elem, b.elem)
  // Struct and enum types are nominal: two declarations with the same shape are still
  // different types. Names are unique within a program (duplicates are rejected).
  if (isStruct(a) && isStruct(b)) return a.name === b.name
  if (isEnum(a) && isEnum(b)) return a.name === b.name
  return false
}

export const compatible = (a, b) => sameType(a, b) || a === 'error' || b === 'error'

// Bytes one value of this type occupies inside an array (and as an array slot).
// All Romeo values fit in a Wasm i32 except f64, which needs 8 bytes.
export const slotSize = (t) => (t === 'f64' ? 8 : 4)

// Closest name within edit distance 2 (used for "did you mean ...?" diagnostics).
export function nearest(name, candidates) {
  let best = null
  let bestDist = 3
  for (const c of candidates) {
    if (c === name) continue
    const d = editDistance(name, c, bestDist)
    if (d < bestDist || (d === bestDist && best !== null && c < best)) {
      if (d < bestDist) { best = c; bestDist = d }
      else if (c < best) best = c
    }
  }
  return best
}

function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  const prev = new Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost)
      diag = tmp
    }
  }
  return prev[b.length]
}

export const withSuggestion = (base, name, candidates) => {
  const s = nearest(name, candidates)
  return s ? `${base}; did you mean '${s}'?` : base
}

// Lexicographic comparison of two byte arrays: -1, 0 or 1.
export function compareBytes(a, b) {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1
}

// Saturating f64 -> i32, matching Wasm's i32.trunc_sat_f64_s used by runtime casts.
export function satF64ToI32(v) {
  if (Number.isNaN(v)) return 0
  if (v >= 2147483647) return 2147483647
  if (v <= -2147483648) return -2147483648
  return Math.trunc(v) | 0
}
