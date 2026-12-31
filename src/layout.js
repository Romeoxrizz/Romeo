// Type layout stage: field offsets and sizes for structs and enums.
// Input: a type shell, optional generic bindings, and env { resolveType(raw, bindings),
//        error(node, message) }.
// Output: shell.fields/fieldMap/size or shell.variants/variantMap/size, filled in place.
// Invariant: offsets are aligned to the slot size (4 or 8), objects are at least 8 bytes
// and at most 2 GiB; duplicate fields/variants are reported, not silently overwritten.
import { slotSize } from './types.js'

export const alignUp = (n, a) => Math.ceil(n / a) * a

export function layoutStruct(shell, bindings, env) {
  const label = shell.baseName ?? shell.name
  let offset = 0
  for (const f of shell.def.fields) {
    const t = env.resolveType(f.type, bindings)
    if (shell.fieldMap.has(f.name)) {
      env.error(f, `duplicate field '${f.name}' in struct '${label}'`)
      continue
    }
    const sz = slotSize(t)
    offset = alignUp(offset, sz)
    const field = { name: f.name, type: t, offset }
    shell.fields.push(field)
    shell.fieldMap.set(f.name, field)
    offset += sz
  }
  shell.size = Math.max(8, alignUp(offset, 8))
  if (shell.size > 2147483647) {
    env.error(shell.def, `struct '${label}' is too large (it would need more than 2 GiB of memory)`)
  }
  return shell
}

// Enum layout: [tag: i32] at offset 0, payload slots at offsets 8, 16, ... aligned to
// their field's size. Every variant shares the largest variant's allocation.
export function layoutEnum(shell, bindings, env) {
  const label = shell.baseName ?? shell.name
  if (shell.def.variants.length === 0) {
    env.error(shell.def, `enum '${label}' must declare at least one variant`)
  }
  let maxEnd = 8
  for (const v of shell.def.variants) {
    if (shell.variantMap.has(v.name)) {
      env.error(v, `duplicate variant '${v.name}' in enum '${label}'`)
      continue
    }
    const fields = []
    const offsets = []
    let offset = 8
    for (const raw of v.fields) {
      const t = env.resolveType(raw, bindings)
      const sz = slotSize(t)
      offset = alignUp(offset, sz)
      fields.push(t)
      offsets.push(offset)
      offset += sz
    }
    const variant = { name: v.name, tag: shell.variants.length, fields, offsets }
    shell.variants.push(variant)
    shell.variantMap.set(v.name, variant)
    maxEnd = Math.max(maxEnd, offset)
  }
  shell.size = Math.max(8, alignUp(maxEnd, 8))
  if (shell.size > 2147483647) {
    env.error(shell.def, `enum '${label}' is too large (it would need more than 2 GiB of memory)`)
  }
  return shell
}
