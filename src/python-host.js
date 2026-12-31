// Synchronous Python library calls for Romeo's host interface.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const worker = fileURLToPath(new URL('../integrations/python/romeo_lang/call_worker.py', import.meta.url))

export function createPythonHost({ python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3') } = {}) {
  return {
    python_call: request => {
      const result = spawnSync(python, ['-B', worker], {
        input: JSON.stringify(request), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
      })
      if (result.error) throw new Error('Cannot start Python: ' + result.error.message)
      if (result.status !== 0) throw new Error('Python worker failed: ' + result.stderr)
      let response
      try { response = JSON.parse(result.stdout) }
      catch { throw new Error('Python worker returned an invalid response') }
      if (!response.ok) throw new Error(response.error)
      if (response.stdout) process.stderr.write(response.stdout)
      return response.value
    },
    json_get: ({ value, key }) => {
      if (value == null || !Object.hasOwn(value, key)) throw new Error('JSON key not found: ' + key)
      return value[key]
    },
  }
}
