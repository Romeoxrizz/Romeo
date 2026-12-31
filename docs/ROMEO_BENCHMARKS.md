# Romeo Benchmarks — status and protocol

Status: includes a current paired Romeo/Wasm, C, Rust, Go, JavaScript, and Python benchmark plus
historical 0.2–0.4 measurements. The paired harness checks exact results and records
every timed sample, source hashes, runtime versions, and machine metadata. Results
from one machine are observations, not general performance claims.

Any number in this file is dated and tied to the environment below. Numbers from
other machines or future compilers must be re-measured, not copied.

## Expanded paired run — 1.0.0 — 2026-12-31

Reproduce with `npm run bench:fair -- --samples 15 --warmups 4 --output
benchmarks/your-run.json`. The raw capture is
[`romeo-fair-1.0.0-linux-x64-six-runtime-2026-12-31.json`](../benchmarks/romeo-fair-1.0.0-linux-x64-six-runtime-2026-12-31.json).
All six implementations run the same three algorithms and iteration counts. The
capture records source SHA-256 digests, exact compiler/runtime versions, and all
timed samples.

Environment: Linux x64, Intel Core i5-1135G7, Node v22.23.5, Python 3.14.10,
GCC 16.2.1, rustc 1.100.1, Go 1.27.5. C uses `-O2`, Rust uses `-O`, and Go
uses its release compiler defaults. Each native executable is built before timing
and kept alive across requests; compilation and process startup are excluded.
Each workload has four warmups and 15 samples per runtime, in deterministic
shuffled order. Results are checked for exact equality first.

| Workload | Iterations | Romeo/Wasm | Node.js | Python | C | Rust | Go |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sum of `i % 97` | 1,000,000 | 1.340 | 2.520 | 46.946 | 0.891 | 1.053 | 1.455 |
| Iterative Fibonacci modulo 1,000,003 | 1,000,000 | 4.004 | 4.664 | 68.772 | 4.641 | 4.573 | 4.057 |
| Sum of `gcd(i, 97)` | 100,000 | 1.074 | 1.298 | 21.757 | 1.004 | 1.155 | 1.711 |

Times are median milliseconds from the raw run. Romeo is close to the native
implementations on these particular loop workloads and faster than the measured
Node.js and Python versions here. C is faster on two; Go is faster on Fibonacci.
This is evidence for these workloads on this one machine, not a general speed
claim. Memory use, allocations, strings, arrays, startup time, and larger real
projects are not measured.

### Scalar frame-elision change — same numeric workloads

The Wasm emitter now omits heap-mark save/restore instructions for functions proven
not to allocate or escape through host calls. Allocation-capable functions keep the
existing reclamation path. On the same Linux x64 machine, a fresh 15-sample run
before and after the change produced these Romeo/Wasm medians:

| Workload | Before (ms) | After (ms) | Wasm bytes before → after |
| --- | ---: | ---: | ---: |
| Sum | 1.379 | 1.313 | 840 → 816 |
| Fibonacci | 4.014 | 3.695 | 840 → 816 |
| GCD sum | 1.166 | 1.031 | 840 → 816 |

The raw post-change samples and source hashes are in
[`romeo-fair-1.0.0-linux-x64-frame-elision-2026-12-31.json`](../benchmarks/romeo-fair-1.0.0-linux-x64-frame-elision-2026-12-31.json).
This is a single-machine observation on three small loops, not a general speed
claim. The benchmark harness also checked equal results across all its runtimes.

## Earlier paired run — 1.0.0 — 2026-12-31

Reproduce with `npm run bench:fair -- --samples 15 --warmups 4 --output
benchmarks/your-run.json`. The checked-in raw capture is
[`romeo-fair-1.0.0-linux-x64.json`](../benchmarks/romeo-fair-1.0.0-linux-x64.json).
The workload definitions and Romeo source are
[`workloads.json`](../benchmarks/workloads.json) and
[`numeric.romeo`](../benchmarks/numeric.romeo); the JavaScript and Python
implementations are in `tools/bench-fair.mjs` and `tools/bench_fair_python.py`.

All three implementations ran on the same host: Linux x64, Intel Core i5-1135G7,
Node v22.23.5, Python 3.14.10. Each workload has four warmups and 15 timed samples
per runtime, with runtime order deterministically shuffled. Compilation, Wasm
instantiation, and Python process startup are excluded. Every runtime returned the
same checked result.

| Workload | Iterations | Romeo/Wasm median ms | JavaScript/Node median ms | Python median ms |
| --- | ---: | ---: | ---: | ---: |
| Sum of `i % 97` | 1,000,000 | 1.450 | 2.843 | 52.827 |
| Iterative Fibonacci modulo 1,000,003 | 1,000,000 | 3.511 | 4.286 | 62.954 |
| Sum of `gcd(i, 97)` | 100,000 | 1.033 | 1.361 | 21.104 |

These are observations from this one host and these three small integer workloads.
They do not establish a general Romeo speed advantage. The raw JSON has every
sample and SHA-256 digests for the workload and implementation sources.

## 1. Measured: 0.4.0 — 2026-12-30

Environment: Node v26.15.0, Bun 1.4.4, x86_64 Linux, 11th Gen Intel Core i5-1135G7
(2.40 GHz). Compiler version 0.4.0. Same method as §3: `compile(source)` from
`src/index.js`, mean of 500 compiles after 50 warm-ups, in one Node process;
`WebAssembly.validate` is asserted for every module. As with the earlier sections,
times are from separate runs and are not directly comparable across versions; the
compiler grew in 0.4 (3,198 lines in `src/*.js`) and every module now declares six
extra string imports.

### 1.1 Module size and compile time per example

| Example | wasm bytes | compile ms (warm mean) |
| --- | ---: | ---: |
| `hello.romeo` | 627 | 0.064 |
| `fib.romeo` | 650 | 0.136 |
| `gcd.romeo` | 684 | 0.119 |
| `fizzbuzz.romeo` | 731 | 0.101 |
| `primes.romeo` | 750 | 0.154 |
| `collatz.romeo` | 807 | 0.144 |
| `floats.romeo` | 884 | 0.175 |
| `squares.romeo` | 905 | 0.144 |
| `strings.romeo` | 928 | 0.184 |
| `arrays.romeo` | 1,190 | 0.255 |
| `shapes.romeo` | 1,295 | 0.360 |
| `text.romeo` (new in 0.4) | 1,649 | 0.319 |

- Every 0.3 example is exactly 117 bytes larger than in 0.3: the six appended string
  imports (`env.str_cmp` … `env.str_slice`) add fixed boilerplate to every module, even
  programs that never use a string operation. The 0.4 example `text.romeo` (byte
  strings, helpers and `for-in`) is 1,649 bytes. The 12 modules total 11,100 bytes.
- The batch mean across the 12 examples was 0.161 ms/compile in the harness run; the
  per-example means above come from the same run and should be treated as
  order-of-magnitude figures. No cold-start or instantiation numbers are recorded.

### 1.2 Test suite

- 269 tests, all passing (`npm test`): `test/romeo.test.js` 148 (the 0.1/0.2 suites
  plus the `shapes` and `text` examples in the golden loop), `test/structs.test.js` 35
  (0.3: structs, enums, `match`, `shapes` golden), `test/strings_iter.test.js` 54
  (0.4: string indexing, ordering, helpers, errors, invalid UTF-8, const folding,
  `for-in`), and `test/knowledge.test.js` 32 (KB validation, 19 mutation negatives,
  search, records, CLI).

### 1.3 Knowledge-base tooling

Measured separately in the same environment: `validateKb` mean **0.144 ms** and
`searchKb` mean **0.335 ms** over 200 in-process calls each with no explicit warm-up
(Node). `tools/kb.mjs` is 414 lines and is not imported by the compiler or host.
Lookup results are not a compile-time cost.

### 1.4 What is *not* measured (do not claim)

- No runtime speed, allocation-throughput or memory-growth measurement for string
  indexing, the string helpers, `slice`, or `for-in`, and none for the 0.2/0.3
  features; the caveats in §4 apply unchanged.

## 2. Measured: 0.3.0 — 2026-12-30

Environment: Node v26.15.0, Bun 1.4.4, x86_64 Linux, 11th Gen Intel Core i5-1135G7
(2.40 GHz). Compiler version 0.3.0. Same method as §3: `compile(source)` from
`src/index.js`, mean of 500 compiles after 50 warm-ups, in one Node process;
`WebAssembly.validate` is asserted for every module. This run was taken later on the
same machine than the 0.2 log, so absolute compile times are not directly comparable
between the two sections (the compiler is also larger); treat them as
order-of-magnitude figures.

### 2.1 Module size and compile time per example

| Example | wasm bytes | compile ms (warm mean) |
| --- | ---: | ---: |
| `hello.romeo` | 510 | 0.242 |
| `fib.romeo` | 533 | 0.298 |
| `gcd.romeo` | 567 | 0.463 |
| `fizzbuzz.romeo` | 614 | 0.355 |
| `primes.romeo` | 633 | 0.507 |
| `collatz.romeo` | 690 | 0.467 |
| `floats.romeo` | 767 | 0.519 |
| `squares.romeo` | 788 | 0.423 |
| `strings.romeo` | 811 | 0.445 |
| `arrays.romeo` | 1,073 | 0.897 |
| `shapes.romeo` | 1,178 | 1.064 |

- The ten 0.2 examples are byte-for-byte the same size as in 0.2: 0.3 added no host
  imports or runtime helpers, so the shared boilerplate did not grow. The new
  `shapes.romeo` (structs, enums with payloads, `match`) is 1,178 bytes.
- Compile time remains sub-millisecond for the 0.2 examples and ~1.06 ms for `shapes`
  in this run; no cold-start or instantiation numbers are recorded.

### 2.2 Test suite

- 182 tests, all passing (`npm test`): `test/romeo.test.js` 147 (the 146 tests from
  0.1/0.2 plus the `shapes` entry in the example loop) and `test/structs.test.js` 35
  (structs, enums, `match`, `shapes` golden).

### 2.3 What is *not* measured (do not claim)

- No runtime speed comparison, allocation-throughput or memory-growth measurement for
  structs/enums/`match`, or anything else; the caveats in §4 apply unchanged.

## 3. Previously measured: 0.2.0 — 2026-12-30

Environment: Node v26.15.0, Bun 1.4.4, x86_64 Linux, 11th Gen Intel Core i5-1135G7
(2.40 GHz), Chromium 159 headless for the playground checks. Compiler version 0.2.0.

### 3.1 Module size and compile time per example

`compile(source)` from `src/index.js` (lex + parse + const eval + check + emit wasm).
Compile time is the mean of 500 compiles in one Node process after 50 warm-up
compiles; wasm is the byte length of the emitted module (`WebAssembly.validate` is
asserted for every example in the test suite).

| Example | wasm bytes | compile ms (warm mean) |
| --- | ---: | ---: |
| `hello.romeo` | 510 | 0.104 |
| `fib.romeo` | 533 | 0.171 |
| `gcd.romeo` | 567 | 0.182 |
| `fizzbuzz.romeo` | 614 | 0.134 |
| `primes.romeo` | 633 | 0.140 |
| `collatz.romeo` | 690 | 0.243 |
| `floats.romeo` | 767 | 0.198 |
| `squares.romeo` | 788 | 0.225 |
| `strings.romeo` | 811 | 0.176 |
| `arrays.romeo` | 1,073 | 0.478 |

Reproduce with a small script calling `compile()` on each file in a loop (the exact
one-off command used is not checked in; the future harness will be). Notes:

- Every module includes the same import/type/function boilerplate (8 host imports,
  3 runtime helpers, exports, memory), which is why even `hello` is 510 bytes; that
  fixed cost is the reason module sizes sit in a narrow band.
- Compile time is sub-millisecond for all examples in Node on this machine. The
  browser playground's status line reported **0.5–2.6 ms** for the same samples in
  Chromium headless on the same day (browser timer resolution and cold-JIT warm-up
  differ from the Node loop above; treat both as order-of-magnitude figures).
- No cold-start, first-compile, memory-usage, or wall-clock `romeo run` numbers are
  recorded yet. `romeo run` additionally spawns Node and instantiates the module.

### 3.2 Test suite

- 146 tests, all passing (`npm test`, `node --test test/`), covering the 0.1 baseline
  (77 tests) plus the 0.2 feature suites (69 tests).
- Test-suite wall time is not a benchmark target and is not reported here.

### 3.3 What is *not* measured (do not claim)

- No runtime speed comparison against C, Rust, Go, JavaScript, or Python. Earlier
  informal expectations ("close to native for tight numeric loops once bounds checks
  are eliminated", "faster than CPython on loops") are **hypotheses to test** in the
  future benchmark suite, not results.
- No benchmark of recursion depth, allocation throughput, string concatenation
  throughput, or memory growth rate in arrays/strings.
- No `romeo bench` command exists yet.

## 4. Historical benchmark plan (roadmap Phase 4)

### 4.1 Tasks

Pick tasks that isolate different costs and stay small enough to read:

1. **Tight numeric loop** — sum of squares / Collatz: measures integer loop +
   branch cost and function call overhead.
2. **Array heavy** — sieve of Eratosthenes or bubble sort on a fixed `[i32; N]`:
   measures bounds-check + load/store cost; later, bounds-check elimination.
3. **Float math** — Mandelbrot iteration or Newton's method: measures f64 arithmetic
   and casts.
4. **String building** — concatenate and compare: measures `__concat`/`__eq` and
   allocator growth (expected to be slow and memory-hungry until reclamation lands).
5. **Recursion** — naive `fib`: measures call overhead and the stack-depth limit.

### 4.2 Comparison languages

Romeo, C (clang -O2), Rust (rustc -O), Go, and Python 3 **only if** each is installed
in the measuring environment, with the exact compiler versions recorded. If a
language is missing, say so; never invent a number for it.

### 4.3 Methodology

- Pin one machine; record CPU model, OS, Node/Bun/Chromium version, and each
  comparison compiler/interpreter version and flags.
- Each program computes a checksum of its result and prints it (so results cannot be
  optimized away). Include both a small-N correctness run and a larger-N timing run.
- Warm up, run at least 5 repetitions, report median and min/max (or relative spread),
  not a single cherry-picked run.
- Measure separately: (a) compile time, (b) module instantiation, (c) execution time,
  (d) peak memory for the wasm module (engine-specific; use `performance.memory` or
  host RSS labeled as such, not as "Romeo heap"). Do not add unlike numbers together.
- Keep the harness in the repository (`bench/` + `romeo bench` when that command
  exists), print the environment header with every run, and commit raw results
  alongside the summary. The protocol is versioned so results can be compared like
  for like.
- Update this file with a dated section per measurement campaign; keep older sections
  for history rather than overwriting them.

### 4.4 Reporting template

```
date / compiler commit or version
environment: CPU, OS, runtime versions, flags
task | N | language/compiler | checksum | median ms | min–max ms | peak memory | notes
```

Any summary sentence in the README must point at a reproducible section here. If a
claim cannot be reproduced from the checked-in harness and environment notes, it
does not belong in the README.
