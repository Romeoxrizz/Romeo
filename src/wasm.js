// Romeo -> WebAssembly binary emitter (0.4). Writes the .wasm format by hand (no external tools).
//
// Value model: i32 and bool are wasm i32; f64 is wasm f64; str is a wasm i32 pointer to a
// [len:i32][utf8 bytes] header; an array [T; N] is a wasm i32 pointer to N slots of
// slotSize(T) bytes (4 for pointers/bools/i32, 8 for f64); a struct is an i32 pointer to
// its fields at the offsets chosen by the checker; an enum is an i32 pointer to
// [tag:i32][payload slots...]. Every Romeo fn is exported under
// its own name; the module imports its print / to_str helpers, an out-of-bounds reporter
// and the byte-string helpers from `env`, and exports its `memory`.
//
// Memory layout: static string literals start at byte 16; a bump allocator (global 0 = heap start)
// hands out space for strings and arrays; memory grows on demand. Function index layout:
//   0..13 host imports: print_i32, print_f64, print_bool, print_str, i32_to_str, f64_to_str,
//        bool_to_str, out_of_bounds, str_cmp, str_contains, str_starts_with, str_ends_with,
//        str_index_of, str_slice
//   then user functions, then __alloc, __concat, __eq.
import { slotSize } from './types.js'
import { DENSE_BUILTINS } from './builtins.js'
import { KERNEL_API } from './kernel-api.js'
import { PRINT_IMPORT, TO_STR_IMPORT, OUT_OF_BOUNDS_IMPORT, STR_IMPORT } from './abi.js'
import { findReclaimableLoops } from './regions.js'

const I32 = 0x7f
const F64 = 0x7c
const VOID_BLOCK = 0x40

const wasmType = (t) => (t === 'f64' ? F64 : I32)

// ── binary encoding helpers ──────────────────────────────────────────────────────────────────
function uleb(n) {
  const out = []
  let v = n >>> 0
  do {
    let b = v & 0x7f
    v >>>= 7
    if (v !== 0) b |= 0x80
    out.push(b)
  } while (v !== 0)
  return out
}

function sleb(n) {
  const out = []
  let v = n | 0
  for (;;) {
    const byte = v & 0x7f
    v >>= 7
    const done = (v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)
    out.push(done ? byte : byte | 0x80)
    if (done) return out
  }
}

const encoder = new TextEncoder()
const strBytes = (s) => {
  const b = encoder.encode(s)
  return [...uleb(b.length), ...b]
}

const vec = (items) => [...uleb(items.length), ...items.flat()]
const section = (id, bytes) => [id, ...uleb(bytes.length), ...bytes]
const f64Bytes = (value) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setFloat64(0, value, true)
  return [...b]
}

// Fold pure arithmetic trees only. Division and remainder stay at runtime
// so their WebAssembly trap behavior is preserved.
function foldArithmetic(expr, cache) {
  if (!expr || typeof expr !== 'object') return null
  if (cache.has(expr)) return cache.get(expr)
  let value = null
  if (expr.kind === 'int' || expr.kind === 'float') {
    value = { type: expr.kind === 'int' ? 'i32' : 'f64', value: expr.value }
  } else if (expr.kind === 'bool') {
    value = { type: 'bool', value: expr.value }
  } else if (expr.kind === 'unary' && expr.op === '-') {
    const inner = foldArithmetic(expr.expr, cache)
    if (inner) value = { type: inner.type, value: inner.type === 'i32' ? (-inner.value | 0) : -inner.value }
  } else if (expr.kind === 'unary' && expr.op === '!') {
    const inner = foldArithmetic(expr.expr, cache)
    if (inner?.type === 'bool') value = { type: 'bool', value: !inner.value }
  } else if (expr.kind === 'binary' && ['+', '-', '*'].includes(expr.op)) {
    const left = foldArithmetic(expr.left, cache)
    const right = foldArithmetic(expr.right, cache)
    if (left && right && left.type === right.type) {
      let n
      if (expr.op === '+') n = left.value + right.value
      else if (expr.op === '-') n = left.value - right.value
      else n = left.type === 'i32' ? Math.imul(left.value, right.value) : left.value * right.value
      if (left.type === 'i32') n |= 0
      if (Number.isFinite(n)) value = { type: left.type, value: n }
    }
  } else if (expr.kind === 'binary' && ['==', '!=', '<', '<=', '>', '>='].includes(expr.op)) {
    const left = foldArithmetic(expr.left, cache)
    const right = foldArithmetic(expr.right, cache)
    if (left && right && left.type === right.type &&
        (['i32', 'f64'].includes(left.type) || (left.type === 'bool' && ['==', '!='].includes(expr.op)))) {
      const a = left.value, b = right.value
      const comparisons = { '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }
      value = { type: 'bool', value: comparisons[expr.op] }
    }
  }
  cache.set(expr, value)
  return value
}

// ── expression / statement codegen ───────────────────────────────────────────────────────────
const BIN_I32 = {
  '+': 0x6a, '-': 0x6b, '*': 0x6c, '/': 0x6d, '%': 0x6f,
  '==': 0x46, '!=': 0x47, '<': 0x48, '>': 0x4a, '<=': 0x4c, '>=': 0x4e,
}
const BIN_F64 = {
  '+': 0xa0, '-': 0xa1, '*': 0xa2, '/': 0xa3,
  '==': 0x61, '!=': 0x62, '<': 0x63, '>': 0x64, '<=': 0x65, '>=': 0x66,
}
const I32_LT_S = 0x48
const I32_LE_S = 0x4c
const I32_GE_U = 0x4f
const I32_SHL = 0x74
const I32_ADD = 0x6a

class Emitter {
  constructor(fn, mod) {
    this.fn = fn
    this.mod = mod
    this.foldCache = new WeakMap()
    this.code = []
    this.localTypes = []
    this.numParams = fn.params.length
    // A scalar-only call boundary guarantees that no heap pointer can escape this
    // function through its arguments or return value. Reclaim its temporary heap
    // allocations by restoring the bump pointer on every exit.
    this.reclaimLocals = mod.reclaimable.has(fn.name)
    this.heapMark = this.reclaimLocals ? this.allocLocal(I32) : -1
    this.scopes = [new Map(fn.params.map((p, i) => [p.name, i]))]
    this.depth = 0 // number of open block-like constructs; a label's absolute id is the depth before opening it
    this.loops = [] // { breakLabel, continueLabel } (absolute label ids)
  }

  pushScope() { this.scopes.push(new Map()) }
  popScope() { this.scopes.pop() }
  bind(name, index) { this.scopes[this.scopes.length - 1].set(name, index) }

  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (this.scopes[i].has(name)) return this.scopes[i].get(name)
    }
    throw new Error(`internal: unbound variable '${name}' reached codegen`)
  }

  allocLocal(wasmValtype) {
    const index = this.numParams + this.localTypes.length
    this.localTypes.push(wasmValtype)
    return index
  }

  emit(bytes) { this.code.push(...bytes) }
  op(code) { this.code.push(code) }
  opU(code, n) { this.code.push(code, ...uleb(n)) }
  call(idx) { this.code.push(0x10, ...uleb(idx)) }
  constI32(n) { this.code.push(0x41, ...sleb(n)) }
  getLocal(i) { this.opU(0x20, i) }
  setLocal(i) { this.opU(0x21, i) }
  saveHeapMark() { this.opU(0x23, 0); this.setLocal(this.heapMark) }
  restoreHeapMark() { this.getLocal(this.heapMark); this.opU(0x24, 0) }

  // Structured control flow bookkeeping. openBlock returns the label id assigned to the
  // construct (equal to the current depth); relDepth turns a label id into the immediate
  // a `br`/`br_if` needs from the current position.
  openBlock(op, blockType) {
    const label = this.depth
    this.code.push(op, blockType)
    this.depth += 1
    return label
  }

  closeBlock() {
    this.code.push(0x0b)
    this.depth -= 1
  }

  relDepth(label) { return this.depth - 1 - label }
  emitBr(label) { this.code.push(0x0c, ...uleb(this.relDepth(label))) }
  emitBrIf(label) { this.code.push(0x0d, ...uleb(this.relDepth(label))) }

  emitLoad(elemType, offset = 0) {
    if (elemType === 'f64') this.code.push(0x2b, 0x03, ...uleb(offset)) // f64.load align=8
    else this.code.push(0x28, 0x02, ...uleb(offset)) // i32.load align=4
  }

  emitStore(elemType, offset = 0) {
    if (elemType === 'f64') this.code.push(0x39, 0x03, ...uleb(offset)) // f64.store align=8
    else this.code.push(0x36, 0x02, ...uleb(offset)) // i32.store align=4
  }

  // Pushes the address of element `index` in `target` (a checked array access). Evaluates
  // target, then index, once each. The bounds check uses an unsigned compare, so negative
  // indexes fail too; on failure the host's out_of_bounds import is called and the module
  // traps.
  emitIndexAddress(e) {
    const arrType = e.target.type
    const n = arrType.len
    const stride = slotSize(arrType.elem)
    const tmp = this.allocLocal(I32)
    this.emitExpr(e.target) // ptr
    this.emitExpr(e.index) // idx
    this.setLocal(tmp)
    this.getLocal(tmp)
    this.constI32(n)
    this.op(I32_GE_U) // idx >=u n
    this.openBlock(0x04, VOID_BLOCK) // if (void)
    this.getLocal(tmp)
    this.constI32(n)
    this.call(this.mod.imports.outOfBounds)
    this.op(0x00) // unreachable (the import throws; this keeps validation total)
    this.closeBlock()
    this.getLocal(tmp)
    this.constI32(stride === 8 ? 3 : 2)
    this.op(I32_SHL)
    this.op(I32_ADD) // ptr + idx * stride
  }

  // Pushes the byte (0..255, as i32) at `e.index` of the string `e.target`. Evaluates target
  // and index once each, loads the length from the string header, and bounds-checks the
  // index with an unsigned compare (negative indexes fail too). On failure it calls the
  // host's out_of_bounds(index, len) import and traps.
  emitStringByte(e) {
    const ptrIdx = this.allocLocal(I32)
    const idxIdx = this.allocLocal(I32)
    const lenIdx = this.allocLocal(I32)
    this.emitExpr(e.target)
    this.setLocal(ptrIdx)
    this.emitExpr(e.index)
    this.setLocal(idxIdx)
    this.getLocal(ptrIdx)
    this.op(0x28); this.op(0x02); this.op(0x00) // i32.load align=4 offset=0: byte length
    this.setLocal(lenIdx)
    this.getLocal(idxIdx)
    this.getLocal(lenIdx)
    this.op(I32_GE_U) // idx >=u len
    this.openBlock(0x04, VOID_BLOCK) // if (void)
    this.getLocal(idxIdx)
    this.getLocal(lenIdx)
    this.call(this.mod.imports.outOfBounds)
    this.op(0x00) // unreachable
    this.closeBlock()
    this.getLocal(ptrIdx)
    this.constI32(4)
    this.op(I32_ADD)
    this.getLocal(idxIdx)
    this.op(I32_ADD)
    this.op(0x2d); this.op(0x00); this.op(0x00) // i32.load8_u align=1 offset=0
  }

  emitAlloc(totalBytes) {
    this.constI32(totalBytes)
    this.call(this.mod.runtime.alloc)
  }

  emitDenseCall(e) {
    const buffer = e.bufferType, elem = buffer.typeArgs[0]
    const offset = buffer.fieldMap.get('first').offset, stride = slotSize(elem)
    const ptr = this.allocLocal(I32), index = this.allocLocal(I32)
    const address = () => {
      this.getLocal(ptr)
      this.constI32(offset); this.op(I32_ADD)
      this.getLocal(index); this.constI32(stride === 8 ? 3 : 2)
      this.op(I32_SHL); this.op(I32_ADD)
    }
    if (e.name === 'dense_alloc') {
      const seed = this.allocLocal(wasmType(elem)), cap = this.allocLocal(I32)
      this.emitExpr(e.args[0]); this.setLocal(seed)
      this.emitExpr(e.args[1]); this.setLocal(cap)
      // Unsigned (capacity - 1) rejects zero, negative and oversized values.
      this.getLocal(cap); this.constI32(1); this.op(0x6b)
      this.constI32(Math.floor((2147483647 - offset) / stride)); this.op(I32_GE_U)
      this.openBlock(0x04, VOID_BLOCK); this.op(0x00); this.closeBlock()
      this.getLocal(cap); this.constI32(stride); this.op(0x6c)
      this.constI32(offset); this.op(I32_ADD); this.call(this.mod.runtime.alloc); this.setLocal(ptr)
      this.getLocal(ptr); this.getLocal(cap); this.emitStore('i32')
      this.constI32(0); this.setLocal(index)
      const exit = this.openBlock(0x02, VOID_BLOCK), head = this.openBlock(0x03, VOID_BLOCK)
      this.getLocal(index); this.getLocal(cap); this.op(I32_GE_U); this.emitBrIf(exit)
      address(); this.getLocal(seed); this.emitStore(elem)
      this.getLocal(index); this.constI32(1); this.op(I32_ADD); this.setLocal(index)
      this.emitBr(head); this.closeBlock(); this.closeBlock()
      this.getLocal(ptr)
      return
    }
    this.emitExpr(e.args[0]); this.setLocal(ptr)
    if (e.name === 'dense_capacity') { this.getLocal(ptr); this.emitLoad('i32'); return }
    this.emitExpr(e.args[1]); this.setLocal(index)
    let value
    if (e.name === 'dense_set') {
      value = this.allocLocal(wasmType(elem))
      this.emitExpr(e.args[2]); this.setLocal(value)
    }
    const cap = this.allocLocal(I32)
    this.getLocal(ptr); this.emitLoad('i32'); this.setLocal(cap)
    this.getLocal(index); this.getLocal(cap); this.op(I32_GE_U)
    this.openBlock(0x04, VOID_BLOCK)
    this.getLocal(index); this.getLocal(cap); this.call(this.mod.imports.outOfBounds)
    this.op(0x00); this.closeBlock()
    address()
    if (e.name === 'dense_set') { this.getLocal(value); this.emitStore(elem) }
    else this.emitLoad(elem)
  }

  emitBlock(block) {
    this.pushScope()
    for (const stmt of block.stmts) this.emitStmt(stmt)
    if (block.tail) this.emitExpr(block.tail)
    this.popScope()
  }

  emitStmt(stmt) {
    switch (stmt.kind) {
      case 'let': {
        this.emitExpr(stmt.init)
        const idx = this.allocLocal(wasmType(stmt.varType))
        this.setLocal(idx)
        this.bind(stmt.name, idx)
        return
      }
      case 'assign': {
        const idx = this.lookup(stmt.name)
        if (stmt.op === '=') {
          this.emitExpr(stmt.value)
        } else {
          const arith = stmt.op[0]
          this.getLocal(idx)
          this.emitExpr(stmt.value)
          if (stmt.varType === 'str') this.call(this.mod.runtime.concat)
          else if (stmt.varType === 'f64') this.op(BIN_F64[arith])
          else this.op(BIN_I32[arith])
        }
        this.setLocal(idx)
        return
      }
      case 'indexAssign': {
        this.emitIndexAddress(stmt.target)
        this.emitExpr(stmt.value)
        this.emitStore(stmt.target.type)
        return
      }
      case 'fieldAssign': {
        const field = stmt.target.field
        this.emitExpr(stmt.target.target) // pointer to the struct
        this.emitExpr(stmt.value)
        this.emitStore(field.type, field.offset)
        return
      }
      case 'return': {
        if (stmt.value) this.emitExpr(stmt.value)
        if (this.reclaimLocals) this.restoreHeapMark()
        this.op(0x0f) // return
        return
      }
      case 'while': {
        // block { loop { cond; eqz; br_if exit; body; br loop } }
        const lblExit = this.openBlock(0x02, VOID_BLOCK)
        const lblHead = this.openBlock(0x03, VOID_BLOCK)
        this.emitExpr(stmt.cond)
        this.op(0x45) // i32.eqz
        this.emitBrIf(lblExit)
        const regionMark = this.mod.reclaimableLoops.has(stmt) ? this.allocLocal(I32) : -1
        if (regionMark >= 0) { this.opU(0x23, 0); this.setLocal(regionMark) }
        this.loops.push({ breakLabel: lblExit, continueLabel: lblHead })
        this.emitBlock(stmt.body)
        this.loops.pop()
        if (stmt.body.tail && stmt.body.tail.type !== 'void') this.op(0x1a) // drop
        if (regionMark >= 0) { this.getLocal(regionMark); this.opU(0x24, 0) }
        this.emitBr(lblHead)
        this.closeBlock() // end loop
        this.closeBlock() // end block
        return
      }
      case 'for': {
        // let i = start; let end = endExpr
        // block { loop { if !(i < end) break; block { body }; i += 1; br loop } }
        const iIdx = this.allocLocal(I32)
        const endIdx = this.allocLocal(I32)
        this.emitExpr(stmt.start)
        this.setLocal(iIdx)
        this.emitExpr(stmt.end)
        this.setLocal(endIdx)
        this.pushScope()
        this.bind(stmt.varName, iIdx)
        const lblExit = this.openBlock(0x02, VOID_BLOCK)
        const lblHead = this.openBlock(0x03, VOID_BLOCK)
        this.getLocal(iIdx)
        this.getLocal(endIdx)
        this.op(stmt.inclusive ? I32_LE_S : I32_LT_S)
        this.op(0x45) // i32.eqz
        this.emitBrIf(lblExit)
        const regionMark = this.mod.reclaimableLoops.has(stmt) ? this.allocLocal(I32) : -1
        if (regionMark >= 0) { this.opU(0x23, 0); this.setLocal(regionMark) }
        const lblCont = this.openBlock(0x02, VOID_BLOCK)
        this.loops.push({ breakLabel: lblExit, continueLabel: lblCont })
        this.emitBlock(stmt.body)
        this.loops.pop()
        if (stmt.body.tail && stmt.body.tail.type !== 'void') this.op(0x1a) // drop
        if (regionMark >= 0) { this.getLocal(regionMark); this.opU(0x24, 0) }
        this.closeBlock() // end continue block
        this.getLocal(iIdx)
        this.constI32(1)
        this.op(I32_ADD)
        this.setLocal(iIdx)
        this.emitBr(lblHead)
        this.closeBlock() // end loop
        this.closeBlock() // end block
        this.popScope()
        return
      }
      case 'forEach': {
        // Evaluate the array expression once; N is a compile-time constant, so no bounds
        // check is needed. The element is copied into a fresh local each iteration (a
        // pointer copy for str/array/struct/enum elements); assigning the loop variable
        // never writes back to the array.
        // ptr = iterable; i = 0
        // block { loop { if i >=u N break; block { elem = ptr[i]; body }; i += 1; br loop } }
        const arrType = stmt.iterable.type
        const elem = arrType.elem
        const n = arrType.len
        const stride = slotSize(elem)
        const ptrIdx = this.allocLocal(I32)
        const iIdx = this.allocLocal(I32)
        const elemIdx = this.allocLocal(wasmType(elem))
        this.emitExpr(stmt.iterable)
        this.setLocal(ptrIdx)
        this.constI32(0)
        this.setLocal(iIdx)
        this.pushScope()
        this.bind(stmt.varName, elemIdx)
        const lblExit = this.openBlock(0x02, VOID_BLOCK)
        const lblHead = this.openBlock(0x03, VOID_BLOCK)
        this.getLocal(iIdx)
        this.constI32(n)
        this.op(I32_GE_U)
        this.emitBrIf(lblExit)
        const lblCont = this.openBlock(0x02, VOID_BLOCK)
        this.getLocal(ptrIdx)
        this.getLocal(iIdx)
        this.constI32(stride === 8 ? 3 : 2)
        this.op(I32_SHL)
        this.op(I32_ADD) // ptr + i * stride
        this.emitLoad(elem)
        this.setLocal(elemIdx)
        this.loops.push({ breakLabel: lblExit, continueLabel: lblCont })
        this.emitBlock(stmt.body)
        this.loops.pop()
        if (stmt.body.tail && stmt.body.tail.type !== 'void') this.op(0x1a) // drop
        this.closeBlock() // end continue block
        this.getLocal(iIdx)
        this.constI32(1)
        this.op(I32_ADD)
        this.setLocal(iIdx)
        this.emitBr(lblHead)
        this.closeBlock() // end loop
        this.closeBlock() // end block
        this.popScope()
        return
      }
      case 'break':
      case 'continue': {
        const loop = this.loops[this.loops.length - 1]
        this.emitBr(stmt.kind === 'break' ? loop.breakLabel : loop.continueLabel)
        return
      }
      case 'expr': {
        this.emitExpr(stmt.expr)
        if (stmt.expr.type !== 'void') this.op(0x1a) // drop
        return
      }
      default:
        throw new Error(`internal: unknown statement '${stmt.kind}'`)
    }
  }

  emitExpr(e) {
    if (this.mod.foldConstants && (e.kind === 'binary' || e.kind === 'unary')) {
      const folded = foldArithmetic(e, this.foldCache)
      if (folded) {
        if (folded.type === 'i32') this.constI32(folded.value)
        else if (folded.type === 'bool') this.constI32(folded.value ? 1 : 0)
        else { this.op(0x44); this.emit(f64Bytes(folded.value)) }
        return
      }
    }
    switch (e.kind) {
      case 'int':
        this.constI32(e.value)
        return
      case 'float':
        this.op(0x44); this.emit(f64Bytes(e.value))
        return
      case 'str':
        this.constI32(e.offset) // pointer to the pooled literal
        return
      case 'bool':
        this.constI32(e.value ? 1 : 0)
        return
      case 'var':
        this.getLocal(this.lookup(e.name))
        return
      case 'unary': {
        if (e.op === '!') {
          this.emitExpr(e.expr)
          this.op(0x45) // i32.eqz
          return
        }
        if (e.type === 'f64') {
          this.emitExpr(e.expr)
          this.op(0x9a) // f64.neg
          return
        }
        this.constI32(0)
        this.emitExpr(e.expr)
        this.op(0x6b) // i32.sub
        return
      }
      case 'binary': {
        if (e.op === '&&' || e.op === '||') {
          // if (result i32) { left && right | 1 || right }
          this.emitExpr(e.left)
          this.openBlock(0x04, I32)
          if (e.op === '&&') {
            this.emitExpr(e.right)
            this.op(0x05) // else
            this.constI32(0)
          } else {
            this.constI32(1)
            this.op(0x05) // else
            this.emitExpr(e.right)
          }
          this.closeBlock()
          return
        }
        const operand = e.left.type
        this.emitExpr(e.left)
        this.emitExpr(e.right)
        if (operand === 'str') {
          if (e.op === '+') { this.call(this.mod.runtime.concat); return }
          if (e.op === '==' || e.op === '!=') {
            this.call(this.mod.runtime.eq)
            if (e.op === '!=') this.op(0x45)
            return
          }
          // <, <=, >, >=: byte-wise comparison returns -1/0/1, then compare with 0.
          this.call(this.mod.imports.strCmp)
          this.constI32(0)
          this.op(BIN_I32[e.op])
          return
        }
        if (operand === 'f64') {
          this.op(BIN_F64[e.op])
          return
        }
        this.op(BIN_I32[e.op])
        return
      }
      case 'cast': {
        const from = e.expr.type
        const to = e.type
        this.emitExpr(e.expr)
        if (from === to) return
        if (from === 'i32' && to === 'f64') {
          this.op(0xb7) // f64.convert_i32_s
        } else {
          this.code.push(0xfc, 0x02) // i32.trunc_sat_f64_s
        }
        return
      }
      case 'index': {
        if (e.target.type === 'str') {
          this.emitStringByte(e)
          return
        }
        this.emitIndexAddress(e)
        this.emitLoad(e.type)
        return
      }
      case 'arrayLit': {
        const t = e.type
        const elem = t.elem
        const stride = slotSize(elem)
        const tmp = this.allocLocal(I32)
        this.emitAlloc(t.len * stride)
        this.setLocal(tmp)
        e.items.forEach((item, i) => {
          this.getLocal(tmp)
          this.emitExpr(item)
          this.emitStore(elem, i * stride)
        })
        this.getLocal(tmp)
        return
      }
      case 'arrayRepeat': {
        const t = e.type
        const elem = t.elem
        const stride = slotSize(elem)
        const ptr = this.allocLocal(I32)
        const valType = wasmType(elem)
        const val = this.allocLocal(valType)
        this.emitAlloc(t.len * stride)
        this.setLocal(ptr)
        this.emitExpr(e.value)
        this.setLocal(val)
        if (t.len > 0) {
          const iIdx = this.allocLocal(I32)
          this.constI32(0)
          this.setLocal(iIdx)
          // block { loop { if i >= len break; ptr[i] = val; i += 1; br loop } }
          const lblExit = this.openBlock(0x02, VOID_BLOCK)
          const lblHead = this.openBlock(0x03, VOID_BLOCK)
          this.getLocal(iIdx)
          this.constI32(t.len)
          this.op(I32_GE_U)
          this.emitBrIf(lblExit)
          this.getLocal(ptr)
          this.getLocal(iIdx)
          this.constI32(stride === 8 ? 3 : 2)
          this.op(I32_SHL)
          this.op(I32_ADD)
          this.getLocal(val)
          this.emitStore(elem)
          this.getLocal(iIdx)
          this.constI32(1)
          this.op(I32_ADD)
          this.setLocal(iIdx)
          this.emitBr(lblHead)
          this.closeBlock()
          this.closeBlock()
        }
        this.getLocal(ptr)
        return
      }
      case 'structLit': {
        const tmp = this.allocLocal(I32)
        this.emitAlloc(e.type.size)
        this.setLocal(tmp)
        for (const item of e.fields) {
          this.getLocal(tmp)
          this.emitExpr(item.value)
          this.emitStore(item.field.type, item.field.offset)
        }
        this.getLocal(tmp)
        return
      }
      case 'field': {
        this.emitExpr(e.target)
        this.emitLoad(e.field.type, e.field.offset)
        return
      }
      case 'enumCtor': {
        const tmp = this.allocLocal(I32)
        const variant = e.variant
        this.emitAlloc(e.type.size)
        this.setLocal(tmp)
        this.getLocal(tmp)
        this.constI32(variant.tag)
        this.emitStore('i32', 0)
        e.args.forEach((arg, i) => {
          this.getLocal(tmp)
          this.emitExpr(arg)
          this.emitStore(variant.fields[i], variant.offsets[i])
        })
        this.getLocal(tmp)
        return
      }
      case 'block': {
        this.emitBlock(e)
        return
      }
      case 'match': {
        this.emitMatch(e)
        return
      }
      case 'call': {
        if (DENSE_BUILTINS.has(e.name)) { this.emitDenseCall(e); return }
        if (Object.hasOwn(KERNEL_API, e.name)) throw new Error(e.name + ' requires the kernel target')
        if (e.name === 'poll_key') { this.call(this.mod.imports.poll_key); return }
        if (e.name === 'read_key' || e.name === 'write_char') {
          for (const arg of e.args) this.emitExpr(arg)
          this.call(this.mod.imports[e.name]); return
        }
        if (e.name === 'read_source') { this.call(this.mod.imports.read_source); return }
        if (e.name === 'json_get') {
          this.emitExpr(e.args[0])
          this.emitExpr(e.args[1])
          this.call(this.mod.imports.json_get)
          return
        }
        if (['parse_i32', 'parse_f64', 'parse_bool', 'json_quote', 'json_unquote'].includes(e.name)) {
          this.emitExpr(e.args[0])
          this.call(this.mod.imports[e.name])
          return
        }
        if (e.name === 'host_call') {
          this.emitExpr(e.args[0])
          this.emitExpr(e.args[1])
          this.call(this.mod.imports.hostCall)
          return
        }
        if (e.name === 'print') {
          const arg = e.args[0]
          this.emitExpr(arg)
          this.call(PRINT_IMPORT[arg.type])
          return
        }
        if (e.name === 'len') {
          const arg = e.args[0]
          if (arg.type && typeof arg.type === 'object' && arg.type.kind === 'array') {
            this.constI32(arg.type.len)
            return
          }
          this.emitExpr(arg)
          this.op(0x28); this.op(0x02); this.op(0x00) // i32.load align=4 offset=0 (string length)
          return
        }
        if (e.name === 'to_str') {
          const arg = e.args[0]
          this.emitExpr(arg)
          if (arg.type !== 'str') this.call(TO_STR_IMPORT[arg.type]) // str is already a string
          return
        }
        if (e.name === 'contains' || e.name === 'starts_with' || e.name === 'ends_with' || e.name === 'index_of') {
          this.emitExpr(e.args[0])
          this.emitExpr(e.args[1])
          const which = { contains: 'contains', starts_with: 'startsWith', ends_with: 'endsWith', index_of: 'indexOf' }[e.name]
          this.call(this.mod.imports[which])
          return
        }
        if (e.name === 'slice') {
          this.emitExpr(e.args[0])
          this.emitExpr(e.args[1])
          this.emitExpr(e.args[2])
          this.call(this.mod.imports.strSlice)
          return
        }
        for (const a of e.args) this.emitExpr(a)
        this.call(this.mod.fnIndex.get(e.name))
        return
      }
      case 'if': {
        this.emitExpr(e.cond)
        this.openBlock(0x04, e.type === 'void' ? VOID_BLOCK : wasmType(e.type))
        this.emitBlock(e.then)
        if (e.else) {
          this.op(0x05) // else
          if (e.else.kind === 'if') this.emitExpr(e.else)
          else this.emitBlock(e.else)
        }
        this.closeBlock()
        return
      }
      default:
        throw new Error(`internal: unknown expression '${e.kind}'`)
    }
  }

  // Match codegen. The scrutinee is evaluated once into a local. Each arm gets its own
  // void block as a "next arm" target: a failing pattern branches to the end of that
  // block, a matching arm evaluates its body and branches to the outer result block with
  // the arm's value (if any) on the stack.
  emitMatch(e) {
    const scrut = this.allocLocal(wasmType(e.scrutinee.type))
    this.emitExpr(e.scrutinee)
    this.setLocal(scrut)
    const resultType = e.type
    const lblExit = this.openBlock(0x02, resultType === 'void' ? VOID_BLOCK : wasmType(resultType))
    for (const arm of e.arms) {
      const lblNext = this.openBlock(0x02, VOID_BLOCK)
      this.pushScope()
      this.emitPatternTest(arm.pattern, () => this.getLocal(scrut), lblNext)
      this.emitExpr(arm.body)
      this.emitBr(lblExit)
      this.popScope()
      this.closeBlock() // end of this arm's next-arm block
    }
    // The checker guarantees exhaustiveness; this keeps validation total if that ever slips.
    this.op(0x00) // unreachable
    this.closeBlock()
  }

  // Emit a test for `pat` against the value produced by emitValue(). On mismatch branch
  // to failLabel; on match fall through. Binding patterns copy their value into a local
  // bound in the current (arm) scope, so the arm body can read it.
  emitPatternTest(pat, emitValue, failLabel) {
    switch (pat.kind) {
      case 'wildcard':
        return
      case 'bind': {
        const idx = this.allocLocal(wasmType(pat.type))
        emitValue()
        this.setLocal(idx)
        this.bind(pat.name, idx)
        return
      }
      case 'int':
      case 'bool': {
        emitValue()
        this.constI32(pat.kind === 'bool' ? (pat.value ? 1 : 0) : pat.value)
        this.op(0x46) // i32.eq
        this.op(0x45) // i32.eqz
        this.emitBrIf(failLabel)
        return
      }
      case 'float': {
        emitValue()
        this.op(0x44) // f64.const
        this.emit(f64Bytes(pat.value))
        this.op(0x61) // f64.eq
        this.op(0x45) // i32.eqz
        this.emitBrIf(failLabel)
        return
      }
      case 'str': {
        emitValue()
        this.constI32(pat.offset)
        this.call(this.mod.runtime.eq)
        this.op(0x45) // i32.eqz
        this.emitBrIf(failLabel)
        return
      }
      case 'enum': {
        const ptr = this.allocLocal(I32)
        emitValue()
        this.setLocal(ptr)
        this.getLocal(ptr)
        this.emitLoad('i32', 0) // tag
        this.constI32(pat.variant.tag)
        this.op(0x46) // i32.eq
        this.op(0x45) // i32.eqz
        this.emitBrIf(failLabel)
        pat.args.forEach((sub, i) => {
          const fieldType = pat.variant.fields[i]
          const offset = pat.variant.offsets[i]
          this.emitPatternTest(sub, () => {
            this.getLocal(ptr)
            this.emitLoad(fieldType, offset)
          }, failLabel)
        })
        return
      }
      default:
        throw new Error(`internal: unknown pattern '${pat.kind}'`)
    }
  }

  finish() {
    if (this.reclaimLocals) this.saveHeapMark()
    this.emitBlock(this.fn.body)
    const bodyType = this.fn.body.tail ? this.fn.body.tail.type : 'void'
    if (this.fn.ret !== null && bodyType === 'void') this.op(0x00) // unreachable fallthrough
    if (this.reclaimLocals) this.restoreHeapMark()
    this.op(0x0b)

    const groups = []
    for (const t of this.localTypes) {
      const last = groups[groups.length - 1]
      if (last && last[1] === t) last[0] += 1
      else groups.push([1, t])
    }
    const locals = [...uleb(groups.length), ...groups.flatMap(([count, t]) => [...uleb(count), t])]
    const body = [...locals, ...this.code]
    return [...uleb(body.length), ...body]
  }
}

// ── runtime helpers (hand-written wasm) ──────────────────────────────────────────────────────
// __alloc(n: i32) -> i32   bump allocator; grows memory when the heap passes the end.
function rtAlloc() {
  const body = [
    ...uleb(1), ...uleb(2), I32, // locals: old, end
    0x23, 0x00, 0x21, 0x01, // old = global 0
    0x20, 0x01, 0x20, 0x00, 0x41, 0x07, 0x6a, 0x41, ...sleb(-8), 0x71, 0x6a, 0x21, 0x02, // end = old + ((n+7)&~7)
    0x02, VOID_BLOCK, // block
    0x03, VOID_BLOCK, // loop
    0x20, 0x02, // local.get end
    0x3f, 0x00, // memory.size
    0x41, 0x10, 0x74, // << 16
    0x4d, // i32.le_u
    0x0d, 0x01, // br_if 1 (exit)
    0x41, 0x01, 0x40, 0x00, // memory.grow 1
    0x41, ...sleb(-1), 0x46, // == -1
    0x04, VOID_BLOCK, 0x00, 0x0b, // if { unreachable }
    0x0c, 0x00, // br 0
    0x0b, 0x0b,
    0x20, 0x02, 0x24, 0x00, // global 0 = end
    0x20, 0x01, // return old
    0x0b,
  ]
  return [...uleb(body.length), ...body]
}

// __concat(a: i32, b: i32) -> i32   new string = len(a)+len(b), bytes(a), bytes(b)
function rtConcat(allocIdx) {
  const body = [
    ...uleb(1), ...uleb(3), I32, // locals: alen, blen, p
    0x20, 0x00, 0x28, 0x02, 0x00, 0x21, 0x02, // alen = load(a)
    0x20, 0x01, 0x28, 0x02, 0x00, 0x21, 0x03, // blen = load(b)
    0x20, 0x02, 0x20, 0x03, 0x6a, 0x41, 0x04, 0x6a, // len + 4
    0x10, ...uleb(allocIdx), 0x21, 0x04, // p = __alloc(...)
    0x20, 0x04, 0x20, 0x02, 0x20, 0x03, 0x6a, 0x36, 0x02, 0x00, // store(p, alen+blen)
    0x20, 0x04, 0x41, 0x04, 0x6a, 0x20, 0x00, 0x41, 0x04, 0x6a, 0x20, 0x02, // dst, src, len
    0xfc, 0x0a, 0x00, 0x00, // memory.copy
    0x20, 0x04, 0x41, 0x04, 0x6a, 0x20, 0x02, 0x6a, 0x20, 0x01, 0x41, 0x04, 0x6a, 0x20, 0x03,
    0xfc, 0x0a, 0x00, 0x00, // memory.copy
    0x20, 0x04, 0x0b, // return p
  ]
  return [...uleb(body.length), ...body]
}

// __eq(a: i32, b: i32) -> i32   1 when the bytes match
function rtEq() {
  const body = [
    ...uleb(1), ...uleb(3), I32, // locals: alen, blen, i
    0x20, 0x00, 0x28, 0x02, 0x00, 0x21, 0x02,
    0x20, 0x01, 0x28, 0x02, 0x00, 0x21, 0x03,
    0x20, 0x02, 0x20, 0x03, 0x47, // alen != blen
    0x04, VOID_BLOCK, 0x41, 0x00, 0x0f, 0x0b, // if -> return 0
    0x41, 0x00, 0x21, 0x04, // i = 0
    0x02, VOID_BLOCK,
    0x03, VOID_BLOCK,
    0x20, 0x04, 0x20, 0x02, 0x4f, 0x0d, 0x01, // if i >= alen -> exit
    0x20, 0x00, 0x41, 0x04, 0x6a, 0x20, 0x04, 0x6a, 0x2d, 0x00, 0x00, // load8_u(a+4+i)
    0x20, 0x01, 0x41, 0x04, 0x6a, 0x20, 0x04, 0x6a, 0x2d, 0x00, 0x00, // load8_u(b+4+i)
    0x47, // !=
    0x04, VOID_BLOCK, 0x41, 0x00, 0x0f, 0x0b, // if -> return 0
    0x20, 0x04, 0x41, 0x01, 0x6a, 0x21, 0x04, // i += 1
    0x0c, 0x00,
    0x0b, 0x0b,
    0x41, 0x01, 0x0b, // return 1
  ]
  return [...uleb(body.length), ...body]
}

// ── module assembly ──────────────────────────────────────────────────────────────────────────
const ANNOTATION_KEYS = new Set(['type', 'offset', 'field', 'enumType', 'variant'])

export function emitWasm(program, { foldConstants = true } = {}) {
  const fns = program.fns
  const fnNames = new Set(fns.map(fn => fn.name))
  const hostEscapeCalls = new Set(['print', 'host_call', 'read_source', 'read_key', 'write_char', 'poll_key'])
  const allocatingCalls = new Set(['to_str', 'slice', 'json_quote', 'json_unquote', 'json_get'])
  const callInfo = new Map()
  for (const fn of fns) {
    const calls = new Set()
    let hasHostEscape = false
    let allocates = false
    const seen = new WeakSet()
    const inspect = node => {
      if (!node || typeof node !== 'object' || seen.has(node)) return
      seen.add(node)
      if (Array.isArray(node)) { for (const item of node) inspect(item); return }
      if (['arrayLit', 'arrayRepeat', 'structLit', 'enumCtor'].includes(node.kind) ||
          (node.kind === 'binary' && node.op === '+' && node.left?.type === 'str')) allocates = true
      if (node.kind === 'call') {
        if (hostEscapeCalls.has(node.name)) hasHostEscape = true
        if (allocatingCalls.has(node.name)) allocates = true
        if (fnNames.has(node.name)) calls.add(node.name)
      }
      for (const key of Object.keys(node)) {
        if (ANNOTATION_KEYS.has(key)) continue
        inspect(node[key])
      }
    }
    inspect(fn.body)
    callInfo.set(fn.name, { calls, hasHostEscape, allocates })
  }
  // Only functions that can allocate need to save the heap pointer. Mark direct
  // allocations and their callers; scalar-only numeric functions stay frame-free.
  const mayAllocate = new Set(fns.filter(fn => {
    const info = callInfo.get(fn.name)
    return info.allocates || info.hasHostEscape
  }).map(fn => fn.name))
  let changed
  do {
    changed = false
    for (const [name, info] of callInfo) {
      if (!mayAllocate.has(name) && [...info.calls].some(callee => mayAllocate.has(callee))) {
        mayAllocate.add(name)
        changed = true
      }
    }
  } while (changed)
  const reclaimable = new Set(fns.filter(fn =>
    mayAllocate.has(fn.name) &&
    fn.params.every(p => ['i32', 'f64', 'bool'].includes(p.type)) &&
    (fn.ret === null || ['i32', 'f64', 'bool'].includes(fn.ret))
  ).map(fn => fn.name))
  // Host callbacks can re-enter a module and retain its heap state. Keep such
  // functions and their callers on the ordinary allocator path.
  changed = true
  do {
    changed = false
    for (const name of reclaimable) {
      const info = callInfo.get(name)
      if (info.hasHostEscape || [...info.calls].some(callee => !reclaimable.has(callee))) {
        reclaimable.delete(name)
        changed = true
      }
    }
  } while (changed)

  // Collect and lay out string literals: [len:i32][utf8 bytes], 4-byte aligned, from byte 16.
  let cursor = 16
  const pool = new Map()
  const conversionImports = new Set()
  const visited = new WeakSet()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (visited.has(node)) return
    visited.add(node)
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    // Type objects (including recursive generic shells) and type declarations carry no
    // string literals; skipping them also stops cycles through recursive type fields.
    if (node.kind === 'struct' || node.kind === 'enum' || node.kind === 'array') return
    if (node.kind === 'str') {
      let entry = pool.get(node.value)
      if (!entry) {
        const bytes = encoder.encode(node.value)
        entry = { offset: cursor, bytes }
        pool.set(node.value, entry)
        cursor += 4 + bytes.length
        cursor = (cursor + 3) & ~3
      }
      node.offset = entry.offset
    }
    if (node.kind === 'call' && ['parse_i32', 'parse_f64', 'parse_bool', 'json_quote', 'json_unquote'].includes(node.name))
      conversionImports.add(node.name)
    if (node.kind === 'call' && node.name === 'json_get') conversionImports.add(node.name)
    if (node.kind === 'call' && node.name === 'read_source') conversionImports.add(node.name)
    if (node.kind === 'call' && ['read_key', 'write_char'].includes(node.name)) conversionImports.add(node.name)
    if (node.kind === 'call' && node.name === 'poll_key') conversionImports.add(node.name)
    for (const key of Object.keys(node)) {
      // Skip checker annotations pointing at type layout objects (recursive types would
      // otherwise make this walk loop) and the string-pool offset.
      if (ANNOTATION_KEYS.has(key)) continue
      walk(node[key])
    }
  }
  walk(program)

  const heapStart = (cursor + 15) & ~15
  const data = new Uint8Array(cursor)
  const dv = new DataView(data.buffer)
  for (const entry of pool.values()) {
    dv.setInt32(entry.offset, entry.bytes.length, true)
    data.set(entry.bytes, entry.offset + 4)
  }
  const pages = Math.max(16, Math.ceil((heapStart + 1024) / 65536))

  // Host imports, in index order: 4 printers, 3 to_str converters, out_of_bounds, then the
  // 0.4 byte-string helpers. Appending keeps the 0.2/0.3 indices stable.
  const IMPORT_SIGS = [
    ['print_i32', [I32], null], ['print_f64', [F64], null], ['print_bool', [I32], null], ['print_str', [I32], null],
    ['i32_to_str', [I32], I32], ['f64_to_str', [F64], I32], ['bool_to_str', [I32], I32],
    ['out_of_bounds', [I32, I32], null],
    ['str_cmp', [I32, I32], I32], ['str_contains', [I32, I32], I32], ['str_starts_with', [I32, I32], I32],
    ['str_ends_with', [I32, I32], I32], ['str_index_of', [I32, I32], I32], ['str_slice', [I32, I32, I32], I32],
    ['host_call', [I32, I32], I32],
  ]
  for (const [name, result] of [['parse_i32', I32], ['parse_f64', F64], ['parse_bool', I32], ['json_quote', I32], ['json_unquote', I32]])
    if (conversionImports.has(name)) IMPORT_SIGS.push([name, [I32], result])
  if (conversionImports.has('json_get')) IMPORT_SIGS.push(['json_get', [I32, I32], I32])
  if (conversionImports.has('read_source')) IMPORT_SIGS.push(['read_source', [], I32])
  if (conversionImports.has('read_key')) IMPORT_SIGS.push(['read_key', [], I32])
  if (conversionImports.has('write_char')) IMPORT_SIGS.push(['write_char', [I32], null])
  if (conversionImports.has('poll_key')) IMPORT_SIGS.push(['poll_key', [], I32])
  const IMPORT_COUNT = IMPORT_SIGS.length

  // Function indices: host imports first, then user functions, then runtime helpers.
  const fnIndex = new Map()
  let nextIndex = IMPORT_COUNT
  for (const fn of fns) fnIndex.set(fn.name, nextIndex++)
  const runtime = { alloc: nextIndex++, concat: nextIndex++, eq: nextIndex++ }
  const imports = {
    hostCall: 14,
    outOfBounds: OUT_OF_BOUNDS_IMPORT,
    strCmp: STR_IMPORT.cmp,
    contains: STR_IMPORT.contains,
    startsWith: STR_IMPORT.startsWith,
    endsWith: STR_IMPORT.endsWith,
    indexOf: STR_IMPORT.indexOf,
    strSlice: STR_IMPORT.slice,
  }
  for (const name of conversionImports) imports[name] = IMPORT_SIGS.findIndex(([n]) => n === name)

  // Types.
  const typeList = []
  const typeIndex = new Map()
  const internType = (paramTypes, resultType) => {
    const key = paramTypes.join(',') + '>' + (resultType ?? '')
    if (!typeIndex.has(key)) {
      typeIndex.set(key, typeList.length)
      typeList.push([0x60, ...uleb(paramTypes.length), ...paramTypes, ...uleb(resultType === null ? 0 : 1), ...(resultType === null ? [] : [resultType])])
    }
    return typeIndex.get(key)
  }

  const importTypes = IMPORT_SIGS.map(([name, params, result]) => ({ name, type: internType(params, result) }))
  const fnTypes = fns.map((fn) => internType(fn.params.map((p) => wasmType(p.type)), fn.ret === null ? null : wasmType(fn.ret)))
  const runtimeTypes = [
    internType([I32], I32), // __alloc
    internType([I32, I32], I32), // __concat
    internType([I32, I32], I32), // __eq
  ]

  const mod = { fnIndex, runtime, imports, foldConstants, reclaimable,
    reclaimableLoops: findReclaimableLoops(program) }
  const userBodies = fns.map((fn) => new Emitter(fn, mod).finish())
  const runtimeBodies = [rtAlloc(), rtConcat(runtime.alloc), rtEq()]

  const typeSec = section(1, vec(typeList))
  const importSec = section(2, vec(importTypes.map((imp) => [...strBytes('env'), ...strBytes(imp.name), 0x00, ...uleb(imp.type)])))
  const funcSec = section(3, vec([...fnTypes, ...runtimeTypes].map((t) => uleb(t))))
  const memSec = section(5, vec([[0x00, ...uleb(pages)]]))
  const globalSec = section(6, vec([[I32, 0x01, 0x41, ...sleb(heapStart), 0x0b]]))
  const exportEntries = fns.map((fn) => [...strBytes(fn.name), 0x00, ...uleb(fnIndex.get(fn.name))])
  exportEntries.push([...strBytes('memory'), 0x02, ...uleb(0)])
  exportEntries.push([...strBytes('__alloc'), 0x00, ...uleb(runtime.alloc)]) // host uses it to build strings
  const exportSec = section(7, vec(exportEntries))
  const codeSec = section(10, vec([...userBodies, ...runtimeBodies]))

  const chunks = [
    [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    typeSec, importSec, funcSec, memSec, globalSec, exportSec, codeSec,
  ]

  if (pool.size > 0) {
    const seg = [0x00, 0x41, 0x00, 0x0b, ...uleb(cursor), ...Array.from(data.subarray(0, cursor))]
    chunks.push(section(11, vec([seg])))
  }

  const out = []
  for (const chunk of chunks) for (const b of chunk) out.push(b)
  return new Uint8Array(out)
}
