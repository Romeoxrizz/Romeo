import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addPackage, compileProject } from '../src/project.js'
import { instantiate } from '../src/runner.js'

test('legacy collection and map APIs intentionally share heap-backed aliases during ownership migration', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'romeo-ownership-migration-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of ['collections', 'maps', 'hashmap']) addPackage(name, dir)
  const file = join(dir, 'main.romeo')
  writeFileSync(file, `use "collections"
use "maps"
use "hashmap"
fn main() -> bool {
  let vector = vector_new(0)
  let vector_alias = vector
  let vector_added = vector_push(vector_alias, 7)
  let queue = queue_new(0)
  let queue_alias = queue
  let queue_added = queue_push(queue_alias, 9)
  let ordered = map_new("", 0)
  let ordered_alias = ordered
  let ordered_added = map_put(ordered_alias, "key", 11)
  let hashed = hash_new(0)
  let hashed_alias = hashed
  let hash_added = hash_put(hashed_alias, "key", 13)
  vector_added && queue_added && ordered_added && hash_added && vector_len(vector) == 1 && queue_len(queue) == 1 && map_len(ordered) == 1 && hash_len(hashed) == 1
}`)
  const result = compileProject(file)
  assert.equal(result.ok, true, result.errors.map(error => error.message).join('\n'))
  const exports = await instantiate(result.wasm)
  assert.equal(exports.main(), 1)
})
