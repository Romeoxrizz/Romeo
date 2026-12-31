# Romeo 1.0.0 language guide

## Growable collections

    use "growvec"
    use "hashmap"

    fn main() needs { Stdio } {
      let values = grow_new(0)
      grow_push(values, 42)
      let scores = hash_new(0)
      let fresh = hash_put(scores, "Ada", 42)
      if fresh {
        match hash_get(scores, "Ada") {
          HashValue::Found(n) => print(n),
          HashValue::Missing => print("missing"),
        }
      }
    }

The growable vector allocates 64-element segments on demand. Push and pop
operate at the tail. Random access walks segments and is linear in the number
of segments. It is not contiguous storage. Growable vectors and maps have
reference semantics. A seed establishes the element type without adding an item.

The hash map accepts UTF-8 string keys and generic values. A five-level hash
trie selects a collision chain, where keys are compared by bytes. Put returns
true for an insertion and false for replacement. Remove returns whether the key
existed. The hash is intended for ordinary collection workloads. Branches are
not reclaimed on removal. The runtime retains allocations until program exit.

## Source debugging

With GCC or Clang and GDB installed

    node tools/debug.mjs examples/fib.romeo
    node tools/debug.mjs examples/fib.romeo --line 3 --batch

The tool compiles with debug information and Romeo source locations. GDB
functions have the prefix `rf_` and local variables have the prefix `rv_`.
Interactive sessions support ordinary GDB breakpoints, stepping, backtraces
and variable inspection. The batch option prints a backtrace and locals, then
continues. Set ROMEO_GDB to select another GDB executable. GDB requires the
host to permit debugging child processes. VS Code also supports native
debugging through the existing Romeo extension.

The language server now exposes document symbols for functions, constants,
structs, enums and traits. Definition lookup is limited to declarations in
the current document.

## Native target selection

    CC=clang node src/cli.js native examples/fib.romeo --target x86_64-unknown-linux-gnu -o /tmp/fib

Use `--sysroot DIR` when the target runtime is in a separate sysroot.
Target triples require a compatible Clang toolchain, linker and target C
runtime. Windows builds need a GCC/Clang-compatible toolchain. Native builds
use C statement expressions for match blocks. Cross-target binaries must be
tested on the actual target. Existing CI has Linux, macOS and Windows jobs,
but this release was verified locally on Linux x86-64 only.

## Benchmarks

    node tools/bench-collections.mjs 1000,10000 3

This constructs a vector and string-key index, then consumes the vector and
looks up each record. Each sample checks the checksum on both backends.
Reported times exclude compilation and instantiation. Native uses a fresh
process and a C wall clock, and Wasm uses a fresh instance and a JavaScript
wall clock. There is no warmup. These are synthetic workload results and do
not establish production-scale performance or superiority to other languages.

## Bootstrap status

    node tools/verify-bootstrap.mjs

The restricted bootstrap compiler still compiles itself through stages two
and three with identical output. It also compiles the new Romeo lexer, whose
output is compared with the reference backend on a sample. The full compiler
remains JavaScript. The bootstrap compiler does not yet implement the full
language, type checker, package loader or diagnostics.

## Remaining work

A contiguous growable array, general-purpose high-performance hash tables,
reclamation, full self-hosting, a public package community, richer debugger
integration, verified additional platforms and production application
benchmarks remain open. The current packages and tools are previews.

## Reproducible local packages

`romeo pkg add NAME_OR_DIR --project DIR` records the dependency in `romeo.json`
and writes `romeo.lock`. Lock version 2 pins every bundled package plus local
overrides by declared version, source SHA-256, and package manifest SHA-256.
Project compilation verifies a package against its lock entry before compiling
it. Commit both `romeo.json` and `romeo.lock`; changes to either package source
or manifest are rejected until intentionally refreshed.

Run `romeo pkg status --project DIR` to see missing, changed, or unpinned
packages. `romeo pkg update NAME_OR_DIR --project DIR` replaces one installed
local package and refreshes the lock, printing the old and new versions and
source hashes. `romeo pkg lock --project DIR` explicitly refreshes all pins
after intentional source changes. Older version 1 locks remain readable for
their installed local dependencies; run `pkg lock` to upgrade them to version
2 and pin the bundled catalog.

The compiler emits deterministic Wasm bytes for the same sources and locked
packages. `romeo build FILE --verify-reproducible` compiles the project twice,
compares the outputs byte for byte, and reports the SHA-256 digest. This checks
repeatability on the current toolchain; reproducible builds across compiler
versions still require pinning the Romeo compiler revision too.
