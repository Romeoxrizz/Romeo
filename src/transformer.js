// CPU causal transformer built from differentiable tensor-host operations.
import { createTensorHost } from './tensor-host.js'

export function createTransformer(options = {}, saved = null) {
  const config = { vocab: 258, context: 32, width: 32, heads: 4, layers: 2, hidden: 64, seed: 42, ...options }
  const { vocab, context, width, heads, layers, hidden } = config
  if (![vocab, context, width, heads, layers, hidden].every(x => Number.isSafeInteger(x) && x > 0) ||
      width % heads || (width / heads) % 2 || layers > 32)
    throw new Error('Invalid transformer dimensions; head width must be even')
  const t = createTensorHost({ maxElements: config.maxElements ?? 16_777_216 })
  const params = {}, ids = []
  let seed = config.seed >>> 0
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function parameter(name, shape, scale = 0, fill = 0) {
    const size = shape.reduce((a,b) => a*b, 1)
    if (!Number.isSafeInteger(size) || size > (config.maxElements ?? 16_777_216))
      throw new Error('Transformer parameter exceeds the tensor limit: ' + name)
    const record = saved?.[name]
    if (saved && (!record || JSON.stringify(record.shape) !== JSON.stringify(shape) ||
        !Array.isArray(record.data) || record.data.length !== size || !record.data.every(Number.isFinite)))
      throw new Error('Invalid checkpoint parameter: ' + name)
    const data = record ? record.data : Array.from({ length: size }, () => scale ? (2 * random() - 1) * scale : fill)
    const id = t.tensor_new({ shape, data, requires_grad: true })
    params[name] = id; ids.push(id)
    return id
  }
  parameter('embedding', [vocab, width], 0.1)
  parameter('final_norm', [width], 0, 1)
  for (let l = 0; l < layers; l++) {
    const p = 'layer' + l + '.'
    parameter(p + 'attn_norm', [width], 0, 1)
    parameter(p + 'ffn_norm', [width], 0, 1)
    for (let h = 0; h < heads; h++) for (const key of ['q','k','v'])
      parameter(p + h + '.' + key, [width, width / heads], 1 / Math.sqrt(width))
    parameter(p + 'out', [width, width], 1 / Math.sqrt(width))
    parameter(p + 'gate', [width, hidden], 1 / Math.sqrt(width))
    parameter(p + 'up', [width, hidden], 1 / Math.sqrt(width))
    parameter(p + 'down', [hidden, width], 1 / Math.sqrt(hidden))
  }
  const mm = (a,b) => t.tensor_matmul([a,b])
  const add = (a,b) => t.tensor_add([a,b])
  const mul = (a,b) => t.tensor_mul([a,b])
  function forward(tokens) {
    if (!Array.isArray(tokens) || !tokens.length || tokens.length > context ||
        tokens.some(x => !Number.isInteger(x) || x < 0 || x >= vocab))
      throw new Error('Invalid token sequence')
    let x = t.tensor_gather({ id: params.embedding, indices: tokens })
    for (let l = 0; l < layers; l++) {
      const p = 'layer' + l + '.', norm = mul(t.tensor_rmsnorm({ id: x }), params[p + 'attn_norm'])
      const parts = []
      for (let h = 0; h < heads; h++) {
        const prefix = p + h + '.'
        const q = t.tensor_rope({ id: mm(norm, params[prefix + 'q']) })
        const k = t.tensor_rope({ id: mm(norm, params[prefix + 'k']) })
        const v = mm(norm, params[prefix + 'v'])
        const scores = t.tensor_scale({ id: mm(q, t.tensor_transpose(k)), factor: 1 / Math.sqrt(width / heads) })
        parts.push(mm(t.tensor_causal_softmax(scores), v))
      }
      x = add(x, mm(t.tensor_concat(parts), params[p + 'out']))
      const f = mul(t.tensor_rmsnorm({ id: x }), params[p + 'ffn_norm'])
      const gated = mul(t.tensor_silu(mm(f, params[p + 'gate'])), mm(f, params[p + 'up']))
      x = add(x, mm(gated, params[p + 'down']))
    }
    const norm = mul(t.tensor_rmsnorm({ id: x }), params.final_norm)
    return mm(norm, t.tensor_transpose(params.embedding))
  }
  function train(tokens, targets, { rate = 0.001, decay = 0.01 } = {}) {
    try {
      const logits = forward(tokens), loss = t.tensor_cross_entropy({ id: logits, targets })
      const value = t.tensor_item(loss)
      t.tensor_backward(loss)
      for (const id of ids) t.tensor_adamw({ id, rate, decay })
      return value
    } finally { t.tensor_prune(ids) }
  }
  function logits(tokens) {
    try { return t.tensor_values(forward(tokens)) }
    finally { t.tensor_prune(ids) }
  }
  function generate(tokens, count = 16) {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid generation count')
    const result = [...tokens]
    for (let i = 0; i < count; i++) {
      const values = logits(result.slice(-context)), start = values.length - vocab
      let best = 0
      for (let j = 1; j < vocab; j++) if (values[start+j] > values[start+best]) best = j
      result.push(best)
    }
    return result
  }
  function checkpoint() {
    return { config, parameters: Object.fromEntries(Object.entries(params).map(([name, id]) =>
      [name, { shape: t.tensor_info(id).shape, data: t.tensor_values(id) }])) }
  }
  return { train, logits, generate, checkpoint, config }
}

export function loadTransformer(checkpoint) {
  if (!checkpoint?.config || !checkpoint.parameters) throw new Error('Invalid transformer checkpoint')
  return createTransformer(checkpoint.config, checkpoint.parameters)
}

export function createTransformerHost() {
  const models = new Map()
  let next = 0
  function model(id) {
    const m = models.get(id)
    if (!m) throw new Error('Unknown transformer handle')
    return m
  }
  return {
    lm_new: config => { const id = String(++next); models.set(id, createTransformer(config)); return id },
    lm_load: checkpoint => { const id = String(++next); models.set(id, loadTransformer(checkpoint)); return id },
    lm_train: ({ model: id, tokens, targets, rate, decay }) => model(id).train(tokens, targets, { rate, decay }),
    lm_generate: ({ model: id, tokens, count }) => model(id).generate(tokens, count),
    lm_checkpoint: id => model(id).checkpoint(),
    lm_release: id => models.delete(id),
  }
}
