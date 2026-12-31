// Adapt synchronous JSON-line executables to Romeo host functions.
import { execFileSync } from 'node:child_process'

export function createProcessHost(definitions, { execute = execFileSync } = {}) {
  return Object.fromEntries(Object.entries(definitions).map(([name, definition]) => {
    const { command, args = [] } = definition
    if (typeof command !== 'string') throw new Error('Missing executable for ' + name)
    return [name, value => {
      const output = execute(command, args, {
        input: JSON.stringify(value) + '\n', encoding: 'utf8', timeout: 10000,
      })
      return JSON.parse(output.trim())
    }]
  }))
}
