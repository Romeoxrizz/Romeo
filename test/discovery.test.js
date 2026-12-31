import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discoverApplications } from '../src/discovery.js'
import { compile } from '../src/index.js'
import { instantiate } from '../src/runner.js'
import { readFileSync } from 'node:fs'

test('discovery distinguishes starters and unavailable targets', () => {
  assert.equal(discoverApplications('games')[0].status, 'browser starter')
  assert.equal(discoverApplications('operating systems')[0].status, 'unavailable')
  assert.ok(discoverApplications().length >= 13)
})
test('game movement kernel clamps positions', async () => {
  const source = readFileSync(new URL('../examples/discovery/game.romeo', import.meta.url), 'utf8')
  const result = compile(source)
  assert.equal(result.ok, true)
  const game = await instantiate(result.wasm)
  assert.equal(game.game_step(300, 1, 1), 520)
  assert.equal(game.game_step(600, 1, 1), 600)
  assert.equal(game.game_step(0, -1, 1), 0)
})
