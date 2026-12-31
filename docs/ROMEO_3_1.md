# Romeo 3.1 language preview

This release adds reusable generic collection packages and improves native
compilation of block expressions in match arms. The packages run on both
WebAssembly and the native C backend.

## Getting started

From the source directory, with Node.js installed

    node src/cli.js run examples/collections_demo.romeo
    node src/cli.js run examples/lists_demo.romeo
    node src/cli.js run examples/maps_demo.romeo
    node src/cli.js native examples/maps_demo.romeo -o /tmp/romeo-map
    /tmp/romeo-map
    npm test

Native compilation requires GCC or Clang.

## Packages

| Import | Features |
| --- | --- |
| `use "collections"` | Generic vectors and FIFO ring queues, each with capacity 64 |
| `use "algorithms"` | In-place insertion sort, lower bound and binary search on 64-element arrays |
| `use "lists"` | Persistent singly linked lists, prepend, head, indexing, length, reverse and concatenation |
| `use "maps"` | Insertion-ordered key/value maps with capacity 64 |

For vectors, queues and maps, constructors take seed values to establish
generic types. Seeds do not add entries. Push and put return false when full.
Access and removal return tagged results where appropriate. Collection
structs have reference semantics, so mutations are visible through aliases.
Treat list nodes as immutable. Map lookup is linear, and binary search
requires sorted input. Lists allocate nodes as they grow.

## Verification

The test suite runs a shared Romeo fixture on WebAssembly and, when a C
compiler is available, native code. It checks capacity boundaries, queue
wraparound, duplicate search results, list operations and map updates.

## Remaining work

Romeo still lacks a general growable contiguous vector, hash tables, mature
package hosting and a complete self-hosted compiler. Its current allocators
retain allocations until program exit. Native compilation uses a C compiler,
and the OS kernel supports a smaller scalar subset. Python, Rust and C++
have much broader ecosystems, tooling and production experience. Performance
must be measured per workload.
