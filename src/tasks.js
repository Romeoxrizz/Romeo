// Structured host tasks for Romeo embedders. Romeo Wasm calls remain synchronous;
// host tasks coordinate asynchronous I/O and other host work around Wasm instances.

export class TaskCancelledError extends Error {
  constructor(message = 'Task cancelled', options = {}) {
    super(message, options)
    this.name = 'TaskCancelledError'
  }
}

export class TaskScope {
  constructor({ signal } = {}) {
    this.controller = new AbortController()
    this.signal = this.controller.signal
    this.tasks = new Set()
    this.closed = false
    this.parentSignal = signal
    this.onParentAbort = () => this.cancel(signal.reason)
    if (signal?.aborted) this.cancel(signal.reason)
    else signal?.addEventListener('abort', this.onParentAbort, { once: true })
  }

  spawn(work) {
    if (this.closed) throw new Error('Cannot spawn a task in a closed scope')
    if (typeof work !== 'function') throw new TypeError('Task must be a function')
    const controller = new AbortController()
    const cancelFromScope = () => controller.abort(this.signal.reason)
    if (this.signal.aborted) cancelFromScope()
    else this.signal.addEventListener('abort', cancelFromScope, { once: true })
    const record = { controller, status: 'running', value: undefined, reason: undefined, observed: false }
    record.settled = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw controller.signal.reason ?? new TaskCancelledError()
      return work(controller.signal)
    }).then(
      value => { record.status = 'fulfilled'; record.value = value },
      reason => {
        record.status = controller.signal.aborted ? 'cancelled' : 'rejected'
        record.reason = reason
      },
    ).then(() => {
      this.signal.removeEventListener('abort', cancelFromScope)
      return record
    })
    this.tasks.add(record)
    const result = record.settled.then(done => {
      if (done.status === 'fulfilled') return done.value
      throw done.reason
    })
    // Scope.join observes failures even when nobody awaits this handle. Avoid an
    // unhandled-rejection report while preserving rejection for callers of result.
    result.catch(() => {})
    return {
      get status() { return record.status },
      get signal() { return controller.signal },
      cancel: reason => controller.abort(reason ?? new TaskCancelledError()),
      settled: record.settled,
      result,
    }
  }

  async race(workers) {
    if (!Array.isArray(workers) || workers.length === 0) throw new Error('race requires at least one task')
    const handles = workers.map(worker => this.spawn(worker))
    const winner = await Promise.race(handles.map((handle, index) =>
      handle.settled.then(record => ({ index, record }))))
    for (let index = 0; index < handles.length; index++) {
      if (index !== winner.index) handles[index].cancel(new TaskCancelledError('Lost race'))
    }
    await Promise.all(handles.map(handle => handle.settled))
    winner.record.observed = true
    if (winner.record.status === 'fulfilled') return winner.record.value
    throw winner.record.reason
  }

  cancel(reason = new TaskCancelledError()) {
    if (!this.signal.aborted) this.controller.abort(reason)
  }

  async join() {
    const records = await Promise.all([...this.tasks].map(task => task.settled))
    const errors = records.filter(task => task.status === 'rejected' && !task.observed).map(task => task.reason)
    if (errors.length) throw new AggregateError(errors, `${errors.length} task${errors.length === 1 ? '' : 's'} failed`)
    return records.map(task => task.status === 'fulfilled' ? task.value : undefined)
  }

  async close() {
    this.closed = true
    this.parentSignal?.removeEventListener('abort', this.onParentAbort)
    return this.join()
  }

  static async run(body, { signal } = {}) {
    if (typeof body !== 'function') throw new TypeError('Scope body must be a function')
    const scope = new TaskScope({ signal })
    let value, bodyError
    try { value = await body(scope) }
    catch (error) { bodyError = error; scope.cancel(error) }
    let childError
    try { await scope.close() }
    catch (error) { childError = error }
    if (bodyError && childError) {
      const remaining = childError.errors.filter(error => error !== bodyError)
      if (remaining.length) throw new AggregateError([bodyError, ...remaining], 'Scope body and child tasks failed')
    }
    if (bodyError) throw bodyError
    if (childError) throw childError
    return value
  }
}
