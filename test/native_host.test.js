import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProcessHost } from '../src/native-host.js'

test('native adapter exchanges a JSON line with the selected executable', () => {
  const host = createProcessHost({ distance: { command: 'distance-bin', args: ['--mode'] } }, {
    execute(command, args, options) {
      assert.equal(command, 'distance-bin')
      assert.deepEqual(args, ['--mode'])
      assert.equal(options.input, '[3,4]\n')
      return '5\n'
    },
  })
  assert.equal(host.distance([3, 4]), 5)
})
