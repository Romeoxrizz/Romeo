import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compile, checkSource } from '../src/index.js'
import { run } from '../src/runner.js'

async function output(source) {
  const compiled = compile(source)
  assert.equal(compiled.ok, true, compiled.errors.map(e => e.toString()).join('\n'))
  const lines = []
  await run(compiled.wasm, { print: v => lines.push(v) })
  return lines
}

test('indentation syntax, ranges, boolean words and comments', async () => {
  assert.deepEqual(await output(`#!romeo indent
def main() needs Stdio:
    let total = 0
    for i in range(2, 5):
        if i == 2 or i == 3:
            total += i
        elif not False:
            total += 10
        else:
            pass
    print('total # ' + to_str(total)) # comment
`), ['total # 15'])
})

test('multiline expressions and blank lines retain original positions', async () => {
  assert.deepEqual(await output(`#!romeo indent
def main() needs Stdio:
    let x = (
        2 + 3
    )

    print(x)
`), ['5'])
  const bad = checkSource('#!romeo indent\ndef main():\n    pass\n  pass\n')
  assert.equal(bad.ok, false)
  assert.equal(bad.errors[0].line, 4)
})

test('reject missing blocks, tabs and unexpected indentation', () => {
  for (const source of [
    '#!romeo indent\ndef main():\n',
    '#!romeo indent\ndef main():\n\tpass\n',
    '#!romeo indent\ndef main():\n    let x = 1\n      pass\n',
  ]) assert.equal(checkSource(source).ok, false)
})

test('legacy brace syntax remains supported', async () => {
  assert.deepEqual(await output('fn main() needs { Stdio } { print(7) }'), ['7'])
})

test('def enables indentation without a directive', async () => {
  assert.deepEqual(await output("# comment\ndef main() needs Stdio:\n    print('auto')\n"), ['auto'])
})
