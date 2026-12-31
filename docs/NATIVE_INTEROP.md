# Native process integration

The Node host adapter calls a compiled program using JSON on standard input
and reads one JSON value from standard output. Each call starts a process.
For frequent numeric calls, use Romeo's Wasm functions or a persistent host
integration to avoid process startup overhead.

The examples implement the same distance function in C, C++, Rust, Go and C#.
Build one from the project directory. These commands use Unix-style output names.

    mkdir -p examples/native/build
    cc examples/native/c/distance.c -lm -o examples/native/build/distance
    c++ examples/native/cpp/distance.cpp -o examples/native/build/distance
    rustc examples/native/rust/distance.rs -o examples/native/build/distance
    go build -o examples/native/build/distance examples/native/go/distance.go
    dotnet build examples/native/csharp -o examples/native/build/csharp

For the C# output, use its generated executable as the program path.
On Windows use the corresponding executable path and shell syntax.

Set ROMEO_NATIVE to the absolute executable path, then run

    node src/cli.js run examples/native/demo.romeo --host examples/native/host.mjs

The expected output is 5. A custom host module can register additional
functions with createProcessHost. Functions receive JSON-compatible input.
Programs must write a JSON value to stdout. The adapter runs in Node and
requires the selected language's toolchain or built executable.

## Additional language starters

The same JSON-line convention is illustrated in the Java, Swift, Kotlin,
Dart, Julia, Ruby and Lua example directories. Depending on the language,
set the command to its interpreter or compiled executable and put the
script or class arguments in the adapter's `args` array.

These starters implement a small two-number example. Toolchain availability
and builds vary by platform. The process adapter needs permission to launch
the selected executable.

For an interpreter, set ROMEO_NATIVE to the interpreter executable and
ROMEO_NATIVE_ARGS to a JSON array of arguments. For example, a Ruby host
can use the Ruby executable and an absolute path to distance.rb.

The adapter connects programs through a process protocol. It does not
automatically import language libraries or provide a native compiler.
