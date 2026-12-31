# Romeo 2.0 preview

This preview adds several development paths. The WebAssembly backend remains
the full existing backend.

## Standalone executables

The experimental C backend supports scalar i32, f64 and bool functions,
arithmetic, control flow, and basic printing. Packages, arrays, structs,
generics and host calls are outside its current subset.

    node src/cli.js native examples/native_scalar.romeo -o sum
    node src/cli.js native examples/native_scalar.romeo --emit-c -o sum.c

The first command requires a C11 compiler named cc or configured in CC.
The second emits portable C for compilation with your own toolchain.

## Debugging and editor services

Use `--debug` with native to emit source line directives and compile with
debug information and optimization disabled. A C debugger can inspect the
generated native program. The Romeo source file must remain at its original
path for source display.

    node src/cli.js native examples/native_scalar.romeo --debug -o sum-debug

The language server uses LSP over stdio. Configure an LSP client to launch
`node tools/language-server.mjs`. It supports diagnostics, completion,
function hover and same-file function definitions. The VS Code extension
also provides completion and hover directly. A dedicated Romeo debug adapter
is not included.

## Versioned registry

Publish source packages to a local registry directory and install an exact
version into a project.

    node tools/registry.mjs publish packages/math --registry local-registry
    node tools/registry.mjs add math@1.0.0 --registry local-registry --project my-project
    node tools/registry.mjs serve local-registry --port 8083

The server provides read-only index and package endpoints. A registry URL
can be passed to the add command. Hosting, a public domain, and a community
publication service are still needed for a public registry.

## Standard host services

`src/host-stdlib.js` exposes confined filesystem operations, an allowlisted
process runner, prepared HTTP responses, a clock, and optional SQLite
operations through host_call. Pass `root` to set the filesystem boundary;
paths that escape it fail. File writes replace their destination atomically.
Pass `allowCommands: [process.execPath]` (or other specific executable names)
to enable `process_run`; it never invokes a shell and has a timeout and output
limit. SQLite requires a Node version with node:sqlite. HTTP requests are
prepared asynchronously when the host is created, then returned synchronously
to Romeo as status, headers, and text. The host bridge accepts and returns JSON
values, so Romeo programs can use structured arguments and results.

Node hosts get the filesystem, process and SQLite functions. Browser hosts can
use `createBrowserHost` from `src/browser-stdlib.js` for DOM text/value,
visibility, class, remove and prepared HTTP operations. UI calls use CSS
selectors and write text through `textContent`, so HTML strings are displayed
as text. Browser file access still needs an app supplied picker or file API;
there is no unrestricted browser filesystem. UI calls are synchronous and
database calls use SQLite on Node.

    node src/cli.js run examples/host/read-file.romeo --host examples/host/stdlib.mjs
    node --test test/host-stdlib.test.js
    PYTHONPATH=integrations/python python3 integrations/python/app_starters/parallel.py

## UI and tensors

The Python Tk starter uses desktop widgets driven by Romeo state.
The existing mobile scaffolds use Capacitor. A native mobile widget framework
remains unfinished.

    PYTHONPATH=integrations/python python3 integrations/python/app_starters/desktop_tk.py
    PYTHONPATH=integrations/python python3 integrations/python/examples/tensors.py

The tensor4 package provides CPU operations for fixed-size vectors and 4x4
matrices. GPU training remains outside this preview.

## Benchmarks and contributions

Run `npm run bench`, `npm run bench:fold` and `npm run bench:app`.
The included GitHub Actions workflow runs tests and benchmarks on Linux,
macOS and Windows when hosted in a repository. Only Linux was measured
locally for this preview. Compare results with their recorded runtime and
hardware details.

See CONTRIBUTING.md for the development workflow.
