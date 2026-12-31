// Small deterministic source mutator for parser/compiler robustness checks.
import { compile } from './pipeline.js'

const corpus = [
  'fn main() -> i32 { 0 }',
  'fn add(a: i32, b: i32) -> i32 { a + b }',
  'fn main() -> bool { if true { false } else { true } }',
  'struct Point { x: i32, y: i32 } fn main() -> i32 { (Point { x: 1, y: 2 }).x }',
  'enum Maybe { None, Some(i32) } fn main() -> i32 { match Maybe::Some(4) { Maybe::None => 0, Maybe::Some(x) => x } }',
  'fn main() -> i32 { let x = [1, 2, 3]; x[1] }',
  'fn main( {', 'fn x() { let = 1 }', 'use "unfinished"\n', '"unterminated',
]
const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789_{}[]()<>+-*/%=!&|,.:;" \'\n\t\0🧪'

function randomFor(seed) {
  let state = (seed >>> 0) || 0x9e3779b9
  return max => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5
    return (state >>> 0) % max
  }
}

function mutate(random) {
  let text = corpus[random(corpus.length)]
  const edits = 1 + random(4)
  for (let i = 0; i < edits; i++) {
    const at = random(text.length + 1)
    const op = random(3)
    if (op === 0 && text.length) text = text.slice(0, at) + text.slice(Math.min(at + 1, text.length))
    else if (op === 1) text = text.slice(0, at) + alphabet[random(alphabet.length)] + text.slice(at)
    else if (text.length) text = text.slice(0, at) + alphabet[random(alphabet.length)] + text.slice(at + 1)
  }
  return text
}

export function fuzzCompiler({ seed = 1, cases = 1000, maxLength = 2048 } = {}) {
  if (!Number.isInteger(seed) || !Number.isInteger(cases) || cases < 1 || cases > 1_000_000 ||
      !Number.isInteger(maxLength) || maxLength < 1 || maxLength > 1_000_000)
    throw new Error('Expected an integer seed, cases (1..1000000), and maxLength (1..1000000)')
  const random = randomFor(seed)
  let valid = 0, rejected = 0
  for (let index = 0; index < cases; index++) {
    const source = mutate(random).slice(0, maxLength)
    try {
      const result = compile(source)
      if (result.ok) {
        valid++
        if (!WebAssembly.validate(result.wasm)) throw new Error('compiler returned invalid Wasm')
      } else rejected++
    } catch (error) {
      throw new Error(`compiler fuzz failure at seed ${seed}, case ${index + 1}: ${error.stack}\nsource: ${JSON.stringify(source)}`)
    }
  }
  return { seed, cases, valid, rejected, maxLength }
}
