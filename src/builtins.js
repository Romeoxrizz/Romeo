import { KERNEL_API } from './kernel-api.js'
export const DENSE_BUILTINS = new Set(['dense_alloc', 'dense_get', 'dense_set', 'dense_capacity'])
export const BUILTINS = new Set([
  ...DENSE_BUILTINS,
  'print', 'len', 'to_str', 'host_call', 'read_source',
  'read_key', 'write_char',
  'poll_key', ...Object.keys(KERNEL_API),
  'parse_i32', 'parse_f64', 'parse_bool', 'json_quote', 'json_unquote', 'json_get',
  'contains', 'starts_with', 'ends_with', 'index_of', 'slice',
])
