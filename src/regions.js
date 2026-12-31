// Conservative loop-local heap regions shared by the Wasm and native emitters.
// A loop is eligible only when its body cannot return, branch out, mutate a
// heap object, or call code that could retain a pointer. Values created in the
// body therefore die before the next iteration.
const SKIP = new Set(['type', 'offset', 'field', 'enumType', 'variant'])

function expressionIsLocal(node, seen = new WeakSet()) {
  if (!node || typeof node !== 'object') return true
  if (seen.has(node)) return true
  seen.add(node)
  if (Array.isArray(node)) return node.every(item => expressionIsLocal(item, seen))
  if (['call', 'methodCall', 'hostCall', 'assign', 'indexAssign', 'fieldAssign',
    'return', 'break', 'continue', 'while', 'for', 'forEach'].includes(node.kind)) return false
  for (const key of Object.keys(node)) {
    if (!SKIP.has(key) && !expressionIsLocal(node[key], seen)) return false
  }
  return true
}

function blockIsLocal(block) {
  if (!block || !Array.isArray(block.stmts)) return false
  for (const stmt of block.stmts) {
    if (stmt.kind === 'let' && expressionIsLocal(stmt.init)) continue
    // `if` is represented as an expression statement in Romeo's AST. Its
    // branches are checked recursively and may contain only local statements.
    if (stmt.kind === 'expr' && expressionIsLocal(stmt.expr)) continue
    return false
  }
  return !block.tail || expressionIsLocal(block.tail)
}

export function findReclaimableLoops(program) {
  const loops = new WeakSet()
  const seen = new WeakSet()
  function visit(node) {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) { for (const child of node) visit(child); return }
    if ((node.kind === 'while' || node.kind === 'for') && blockIsLocal(node.body)) loops.add(node)
    for (const key of Object.keys(node)) if (!SKIP.has(key)) visit(node[key])
  }
  visit(program)
  return loops
}
