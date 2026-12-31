// Romeo host ABI constants and builtin tables shared by checker and code generator.
// Import indices are append-only: earlier versions' indices never change.

export const PRINTABLE = new Set(['i32', 'f64', 'bool', 'str'])

// Host import indices (match the import order in wasm.js).
export const PRINT_IMPORT = { i32: 0, f64: 1, bool: 2, str: 3 }
export const TO_STR_IMPORT = { i32: 4, f64: 5, bool: 6 }

// 0.4 host imports, appended after out_of_bounds so the 0.2/0.3 import indices are stable.
// They take string pointers (i32) and work on raw bytes, not decoded text.
export const OUT_OF_BOUNDS_IMPORT = 7
export const STR_IMPORT = {
  cmp: 8,         // str_cmp(a, b) -> i32 : -1, 0 or 1 by unsigned byte order
  contains: 9,    // str_contains(s, sub) -> 1/0
  startsWith: 10, // str_starts_with(s, prefix) -> 1/0
  endsWith: 11,   // str_ends_with(s, suffix) -> 1/0
  indexOf: 12,    // str_index_of(s, sub) -> i32 byte offset, or -1
  slice: 13,      // str_slice(s, start, end) -> str pointer
}
