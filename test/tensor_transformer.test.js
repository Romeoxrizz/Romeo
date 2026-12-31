import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTensorHost } from '../src/tensor-host.js'
import { createTransformer, loadTransformer } from '../src/transformer.js'

test('large dynamic tensors broadcast and reduce gradients', () => {
  const t = createTensorHost()
  const a = t.tensor_new({ shape: [512, 512], data: new Float64Array(512*512).fill(2), requires_grad: true })
  const b = t.tensor_new({ shape: [512], data: new Float64Array(512).fill(3), requires_grad: true })
  const y = t.tensor_sum(t.tensor_mul([a,b]))
  t.tensor_backward(y)
  assert.equal(t.tensor_item(y), 512*512*6)
  assert.equal(t.tensor_values(t.tensor_grad(b))[0], 1024)
  assert.equal(t.tensor_values(t.tensor_grad(a))[0], 3)
})

test('attention primitives and matrix gradients agree with finite differences', () => {
  const t = createTensorHost()
  const make = data => t.tensor_new({ shape: [2, 2], data, requires_grad: true })
  function loss(x) {
    const a = make(x)
    const y = t.tensor_rope({ id: t.tensor_rmsnorm({ id: a }) })
    const z = t.tensor_causal_softmax(y)
    return { a, loss: t.tensor_sum(t.tensor_mul([z,z])) }
  }
  const x = [0.3, -0.7, 1.2, 0.8], result = loss(x)
  t.tensor_backward(result.loss)
  const gradient = t.tensor_values(t.tensor_grad(result.a))
  const eps = 1e-5
  for (let i = 0; i < x.length; i++) {
    const plus = [...x], minus = [...x]
    plus[i] += eps; minus[i] -= eps
    const numeric = (t.tensor_item(loss(plus).loss) - t.tensor_item(loss(minus).loss)) / (2*eps)
    assert.ok(Math.abs(gradient[i] - numeric) < 1e-6)
  }
})

test('causal transformer learns and checkpoint restores inference', () => {
  const model = createTransformer({ vocab: 8, context: 8, width: 4, heads: 1, layers: 1, hidden: 8 })
  const tokens = [0,1,2,3], targets = [1,2,3,0]
  const before = model.train(tokens, targets, { rate: 0.02 })
  let after
  for (let i = 0; i < 100; i++) after = model.train(tokens, targets, { rate: 0.02 })
  assert.ok(after < before * 0.1)
  const restored = loadTransformer(model.checkpoint())
  assert.deepEqual(restored.logits(tokens), model.logits(tokens))
  // Changing future tokens cannot alter earlier logits.
  assert.deepEqual(model.logits([0,1,2]).slice(0,16), model.logits([0,1,7]).slice(0,16))
})
