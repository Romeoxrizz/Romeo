# Romeo for VS Code

Install the supplied VSIX using Extensions → Install from VSIX. Open a
`.romeo` file for syntax highlighting, snippets and inline diagnostics.
Use the editor title action or **Romeo: Run Current File** to run the current
buffer. Output appears in the Romeo output channel.

The extension bundles the Romeo compiler and requires VS Code desktop 1.85
or newer. Browser-only VS Code environments are not supported.

## Native debugging

Build a native executable with debug information using the Romeo CLI:

    node src/cli.js native examples/native_packages.romeo --debug -o main

Open the Romeo source in VS Code. In Run and Debug, create a launch configuration
and select Romeo (GDB). Set `program` to the executable's absolute path.
On Windows, use the executable's .exe path.

The integration requires a GDB installation with DAP support (GDB 14 or newer
with Python support). Set `gdbPath` in the launch configuration if GDB is
outside PATH. Native builds require a C11 compiler. Source paths recorded
during compilation must remain available. Debugging supports the native
backend's scalar subset and imported packages that use that subset.
