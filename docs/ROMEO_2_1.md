# Romeo 2.1

The native C backend now resolves project imports using the same package
loader as the WebAssembly backend. Scalar constants are folded by the
checker. Debug builds retain source locations for imported files.

    node src/cli.js native examples/native_packages.romeo --debug -o main

The example prints 6. The native backend still excludes collections, strings
as values, structs, enums, generics, and host calls.

The VS Code extension includes an optional GDB DAP launch integration. See
editor/vscode/README.md for prerequisites and setup. GDB is installed separately.

The registry remains self-hostable. Mobile applications use Capacitor
scaffolds, CPU tensors use fixed-size operations, and GPU training is
unavailable. Cross-platform CI is configured and requires a hosted runner.
