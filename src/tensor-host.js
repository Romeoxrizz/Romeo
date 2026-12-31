// Dynamic CPU tensors and reverse-mode gradients for the synchronous host API.
export function createTensorHost({ maxElements = 16_777_216 } = {}) {
  const nodes = new Map()
  let serial = 0
  function shapeSize(shape) {
    if (!Array.isArray(shape) || shape.length > 16) throw new Error('Expected a shape of rank at most 16')
    let n = 1
    for (const d of shape) {
      if (!Number.isSafeInteger(d) || d < 1 || n > maxElements / d)
        throw new Error('Invalid or oversized tensor shape')
      n *= d
    }
    return n
  }
  function node(shape, data, parents = [], backward = null, requires = false) {
    const size = shapeSize(shape)
    if (data.length !== size) throw new Error('Tensor data length does not match shape')
    const id = String(++serial)
    const value = { id, shape: [...shape], data: Float64Array.from(data), parents, backward, requires, grad: null }
    nodes.set(id, value)
    return value
  }
  function get(id) {
    const n = nodes.get(id)
    if (!n) throw new Error('Unknown tensor handle: ' + id)
    return n
  }
  function broadcast(a, b) {
    const rank = Math.max(a.length, b.length), shape = []
    for (let i = 0; i < rank; i++) {
      const x = a[a.length - rank + i] ?? 1, y = b[b.length - rank + i] ?? 1
      if (x !== y && x !== 1 && y !== 1) throw new Error('Incompatible broadcast shapes')
      shape.push(Math.max(x, y))
    }
    shapeSize(shape)
    return shape
  }
  function offsets(shape, source) {
    const size = shapeSize(shape), out = new Uint32Array(size)
    for (let flat = 0; flat < size; flat++) {
      let v = flat, stride = 1, index = 0
      for (let d = shape.length - 1; d >= 0; d--) {
        const coordinate = v % shape[d]
        v = Math.floor(v / shape[d])
        const sd = d - (shape.length - source.length)
        if (sd >= 0) {
          if (source[sd] !== 1) index += coordinate * stride
          stride *= source[sd]
        }
      }
      out[flat] = index
    }
    return out
  }
  function binary(ids, multiply) {
    const [a, b] = ids.map(get), shape = broadcast(a.shape, b.shape)
    const ia = offsets(shape, a.shape), ib = offsets(shape, b.shape)
    const data = new Float64Array(ia.length)
    for (let i = 0; i < data.length; i++) data[i] = multiply
      ? a.data[ia[i]] * b.data[ib[i]] : a.data[ia[i]] + b.data[ib[i]]
    const out = node(shape, data, [a, b], grad => {
      for (let i = 0; i < grad.length; i++) {
        if (a.requires) a.grad[ia[i]] += grad[i] * (multiply ? b.data[ib[i]] : 1)
        if (b.requires) b.grad[ib[i]] += grad[i] * (multiply ? a.data[ia[i]] : 1)
      }
    }, a.requires || b.requires)
    return out.id
  }
  function matmul(ids) {
    const [a, b] = ids.map(get)
    if (a.shape.length !== 2 || b.shape.length !== 2 || a.shape[1] !== b.shape[0])
      throw new Error('matmul requires compatible matrices')
    const [m, k] = a.shape, n = b.shape[1]
    const data = new Float64Array(shapeSize([m, n]))
    for (let i = 0; i < m; i++) for (let p = 0; p < k; p++) {
      const v = a.data[i * k + p]
      for (let j = 0; j < n; j++) data[i * n + j] += v * b.data[p * n + j]
    }
    return node([m, n], data, [a, b], grad => {
      for (let i = 0; i < m; i++) for (let p = 0; p < k; p++) for (let j = 0; j < n; j++) {
        if (a.requires) a.grad[i * k + p] += grad[i * n + j] * b.data[p * n + j]
        if (b.requires) b.grad[p * n + j] += a.data[i * k + p] * grad[i * n + j]
      }
    }, a.requires || b.requires).id
  }
  function backward(id) {
    const root = get(id)
    if (root.data.length !== 1 || !root.requires) throw new Error('Backward requires a differentiable scalar')
    const seen = new Set(), stack = [root], order = []
    while (stack.length) {
      const n = stack.pop()
      if (seen.has(n)) continue
      seen.add(n); order.push(n)
      for (const p of n.parents) stack.push(p)
    }
    // IDs increase in construction order, so reverse order is topological.
    order.sort((a, b) => Number(b.id) - Number(a.id))
    for (const n of order) n.grad = n.requires ? new Float64Array(n.data.length) : null
    root.grad[0] = 1
    for (const n of order) if (n.requires && n.backward) n.backward(n.grad)
    return true
  }
  function transpose(id) {
    const a = get(id)
    if (a.shape.length !== 2) throw new Error('transpose requires a matrix')
    const [m, n] = a.shape, data = new Float64Array(a.data.length)
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) data[j * m + i] = a.data[i * n + j]
    return node([n, m], data, [a], g => {
      if (a.requires) for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) a.grad[i * n + j] += g[j * m + i]
    }, a.requires).id
  }
  function scale({ id, factor }) {
    const a = get(id)
    return node(a.shape, a.data.map(x => x * factor), [a], g => {
      if (a.requires) for (let i = 0; i < g.length; i++) a.grad[i] += g[i] * factor
    }, a.requires).id
  }
  function softmax(id) {
    const a = get(id)
    if (a.shape.length !== 2) throw new Error('causal softmax requires a matrix')
    const [m, n] = a.shape, data = new Float64Array(m * n)
    for (let i = 0; i < m; i++) {
      const end = Math.min(i + 1, n)
      let max = -Infinity, sum = 0
      for (let j = 0; j < end; j++) max = Math.max(max, a.data[i * n + j])
      for (let j = 0; j < end; j++) { const k = i * n + j; data[k] = Math.exp(a.data[k] - max); sum += data[k] }
      for (let j = 0; j < end; j++) data[i * n + j] /= sum
    }
    return node(a.shape, data, [a], g => {
      if (!a.requires) return
      for (let i = 0; i < m; i++) {
        let dot = 0
        for (let j = 0; j < n; j++) dot += g[i * n + j] * data[i * n + j]
        for (let j = 0; j < n; j++) { const k = i * n + j; a.grad[k] += data[k] * (g[k] - dot) }
      }
    }, a.requires).id
  }
  function rmsnorm({ id, eps = 1e-6 }) {
    const a = get(id)
    if (a.shape.length !== 2 || !(eps > 0)) throw new Error('rmsnorm requires a matrix and positive epsilon')
    const [m, n] = a.shape, data = new Float64Array(m * n), inv = new Float64Array(m)
    for (let i = 0; i < m; i++) {
      let s = 0
      for (let j = 0; j < n; j++) s += a.data[i*n+j] ** 2
      inv[i] = 1 / Math.sqrt(s / n + eps)
      for (let j = 0; j < n; j++) data[i*n+j] = a.data[i*n+j] * inv[i]
    }
    return node(a.shape, data, [a], g => {
      if (!a.requires) return
      for (let i = 0; i < m; i++) {
        let dot = 0
        for (let j = 0; j < n; j++) dot += g[i*n+j] * a.data[i*n+j]
        for (let j = 0; j < n; j++) {
          const k = i*n+j
          a.grad[k] += g[k] * inv[i] - a.data[k] * inv[i] ** 3 * dot / n
        }
      }
    }, a.requires).id
  }
  function rope({ id, offset = 0 }) {
    const a = get(id)
    if (a.shape.length !== 2 || a.shape[1] % 2 || !Number.isInteger(offset) || offset < 0)
      throw new Error('RoPE requires an even-width matrix and nonnegative offset')
    const [m, n] = a.shape, data = new Float64Array(m*n)
    function rotate(src, dst, inverse) {
      for (let i = 0; i < m; i++) for (let j = 0; j < n; j += 2) {
        const angle = (i + offset) / (10000 ** (j / n))
        const c = Math.cos(angle), s = Math.sin(angle) * (inverse ? -1 : 1), k = i*n+j
        dst[k] += src[k] * c - src[k+1] * s
        dst[k+1] += src[k] * s + src[k+1] * c
      }
    }
    rotate(a.data, data, false)
    return node(a.shape, data, [a], g => { if (a.requires) rotate(g, a.grad, true) }, a.requires).id
  }
  function gather({ id, indices }) {
    const a = get(id)
    if (a.shape.length !== 2 || !Array.isArray(indices) || !indices.length) throw new Error('gather requires matrix rows')
    const [rows, n] = a.shape, data = new Float64Array(shapeSize([indices.length, n]))
    indices.forEach((r, i) => {
      if (!Number.isInteger(r) || r < 0 || r >= rows) throw new Error('Invalid row index')
      data.set(a.data.subarray(r*n, (r+1)*n), i*n)
    })
    return node([indices.length, n], data, [a], g => {
      if (a.requires) indices.forEach((r, i) => {
        for (let j = 0; j < n; j++) a.grad[r*n+j] += g[i*n+j]
      })
    }, a.requires).id
  }
  function concat(ids) {
    const parts = ids.map(get)
    if (!parts.length || parts.some(a => a.shape.length !== 2 || a.shape[0] !== parts[0].shape[0]))
      throw new Error('concat requires matrices with equal row counts')
    const m = parts[0].shape[0], n = parts.reduce((s, a) => s + a.shape[1], 0)
    const data = new Float64Array(shapeSize([m, n]))
    let offset = 0
    for (const a of parts) {
      const w = a.shape[1]
      for (let i = 0; i < m; i++) data.set(a.data.subarray(i*w, (i+1)*w), i*n+offset)
      offset += w
    }
    return node([m, n], data, parts, g => {
      let offset = 0
      for (const a of parts) {
        const w = a.shape[1]
        if (a.requires) for (let i = 0; i < m; i++) for (let j = 0; j < w; j++) a.grad[i*w+j] += g[i*n+offset+j]
        offset += w
      }
    }, parts.some(a => a.requires)).id
  }
  function crossEntropy({ id, targets }) {
    const a = get(id)
    if (a.shape.length !== 2 || !Array.isArray(targets) || targets.length !== a.shape[0])
      throw new Error('cross entropy requires one target per row')
    const [m, n] = a.shape, probs = new Float64Array(m*n)
    let loss = 0
    for (let i = 0; i < m; i++) {
      const target = targets[i]
      if (!Number.isInteger(target) || target < 0 || target >= n) throw new Error('Invalid target')
      let max = -Infinity, sum = 0
      for (let j = 0; j < n; j++) max = Math.max(max, a.data[i*n+j])
      for (let j = 0; j < n; j++) { const k = i*n+j; probs[k] = Math.exp(a.data[k]-max); sum += probs[k] }
      loss += Math.log(sum) + (max - a.data[i*n+target])
      for (let j = 0; j < n; j++) probs[i*n+j] /= sum
    }
    return node([], [loss/m], [a], g => {
      if (!a.requires) return
      for (let i = 0; i < m; i++) for (let j = 0; j < n; j++)
        a.grad[i*n+j] += g[0] * (probs[i*n+j] - (targets[i] === j ? 1 : 0)) / m
    }, a.requires).id
  }
  function update({ id, rate, decay = 0 }) {
    const a = get(id)
    if (!a.requires || a.parents.length || !a.grad || !(rate > 0) || decay < 0)
      throw new Error('Update requires a leaf gradient and positive rate')
    if (!a.m) { a.m = new Float64Array(a.data.length); a.v = new Float64Array(a.data.length); a.step = 0 }
    a.step++
    const c1 = 1 - 0.9 ** a.step, c2 = 1 - 0.999 ** a.step
    for (let i = 0; i < a.data.length; i++) {
      const g = a.grad[i]
      a.m[i] = 0.9*a.m[i] + 0.1*g
      a.v[i] = 0.999*a.v[i] + 0.001*g*g
      a.data[i] = a.data[i] * (1-rate*decay) - rate * (a.m[i]/c1) / (Math.sqrt(a.v[i]/c2)+1e-8)
    }
    return true
  }
  return {
    tensor_new: ({ shape, data, requires_grad = false }) => {
      const size = shapeSize(shape)
      return node(shape, data ?? new Float64Array(size), [], null, Boolean(requires_grad)).id
    },
    tensor_add: ids => binary(ids, false),
    tensor_mul: ids => binary(ids, true),
    tensor_matmul: matmul,
    tensor_transpose: transpose,
    tensor_scale: scale,
    tensor_causal_softmax: softmax,
    tensor_rmsnorm: rmsnorm,
    tensor_rope: rope,
    tensor_gather: gather,
    tensor_concat: concat,
    tensor_cross_entropy: crossEntropy,
    tensor_adamw: update,
    tensor_prune: keep => {
      const retained = new Set(keep)
      for (const id of retained) get(id)
      for (const id of nodes.keys()) if (!retained.has(id)) nodes.delete(id)
      return true
    },
    tensor_relu: id => {
      const a = get(id), data = a.data.map(x => Math.max(0, x))
      return node(a.shape, data, [a], g => {
        if (a.requires) for (let i = 0; i < g.length; i++) if (a.data[i] > 0) a.grad[i] += g[i]
      }, a.requires).id
    },
    tensor_silu: id => {
      const a = get(id), sigmoid = a.data.map(x => x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)))
      return node(a.shape, a.data.map((x, i) => x * sigmoid[i]), [a], g => {
        if (a.requires) for (let i = 0; i < g.length; i++)
          a.grad[i] += g[i] * (sigmoid[i] + a.data[i] * sigmoid[i] * (1 - sigmoid[i]))
      }, a.requires).id
    },
    tensor_sum: id => {
      const a = get(id)
      let total = 0
      for (const x of a.data) total += x
      return node([], [total], [a], g => {
        if (a.requires) for (let i = 0; i < a.grad.length; i++) a.grad[i] += g[0]
      }, a.requires).id
    },
    tensor_backward: backward,
    tensor_grad: id => {
      const a = get(id)
      if (!a.grad) throw new Error('Run backward before requesting a gradient')
      return node(a.shape, a.grad).id
    },
    tensor_info: id => { const a = get(id); return { shape: a.shape, size: a.data.length, requires_grad: a.requires } },
    tensor_item: id => {
      const a = get(id)
      if (a.data.length !== 1) throw new Error('Expected a scalar tensor')
      return a.data[0]
    },
    tensor_values: id => Array.from(get(id).data),
    tensor_release: id => nodes.delete(id),
    tensor_clear: () => { nodes.clear(); return true },
  }
}
