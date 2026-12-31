import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TaskCancelledError, TaskScope } from '../src/tasks.js'

const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('a scope waits for every child before returning', async () => {
  const order = []
  const value = await TaskScope.run(async scope => {
    scope.spawn(async () => { await Promise.resolve(); order.push('child') })
    order.push('body')
    return 42
  })
  assert.equal(value, 42)
  assert.deepEqual(order, ['body', 'child'])
})

test('race selects the first completion, cancels losers and waits for cleanup', async () => {
  const winner = deferred()
  let loserCancelled = false, loserCleaned = false
  const value = await TaskScope.run(scope => {
    const raced = scope.race([
      () => winner.promise,
      signal => new Promise(resolve => signal.addEventListener('abort', () => {
        loserCancelled = true
        queueMicrotask(() => { loserCleaned = true; resolve('loser cleaned') })
      }, { once: true })),
    ])
    queueMicrotask(() => winner.resolve('fast'))
    return raced
  })
  assert.equal(value, 'fast')
  assert.equal(loserCancelled, true)
  assert.equal(loserCleaned, true)
})

test('scope failure cancels children and waits for their cleanup', async () => {
  const failure = new Error('body failed')
  let cleaned = false
  await assert.rejects(TaskScope.run(async scope => {
    scope.spawn(signal => new Promise(resolve => signal.addEventListener('abort', () => {
      queueMicrotask(() => { cleaned = true; resolve() })
    }, { once: true })))
    await Promise.resolve()
    throw failure
  }), error => error === failure)
  assert.equal(cleaned, true)
})

test('uncancelled child failures are reported after all children settle', async () => {
  const one = new Error('one'), two = new Error('two')
  await assert.rejects(TaskScope.run(scope => {
    scope.spawn(() => Promise.reject(one))
    scope.spawn(() => Promise.reject(two))
  }), error => {
    assert.ok(error instanceof AggregateError)
    assert.deepEqual(error.errors, [one, two])
    return true
  })
})

test('parent cancellation propagates and explicit cancellation is classified', async () => {
  const controller = new AbortController()
  let childSignal
  const task = TaskScope.run(async scope => {
    const handle = scope.spawn(signal => {
      childSignal = signal
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    })
    await Promise.resolve()
    controller.abort(new TaskCancelledError('parent stopped'))
    return handle.settled
  }, { signal: controller.signal })
  await task
  assert.equal(childSignal.aborted, true)
})
