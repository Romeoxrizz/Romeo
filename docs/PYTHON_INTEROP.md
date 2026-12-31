# Python interoperability

Romeo can call installed Python libraries from a Romeo program through the
pybridge package. Python is an optional runtime dependency.

    node src/cli.js run examples/python_libraries.romeo --python
    node src/cli.js run examples/python_numpy.romeo --python-bin /path/to/venv/bin/python

The NumPy example requires NumPy in the selected Python environment.
`--python-bin` enables the bridge and chooses the interpreter. On Windows,
use the path to python.exe. The default is PYTHON from the environment, or
python3 on Unix and python on Windows.

## Calls and results

A request names a Python module, callable, positional arguments and optional
keyword arguments. Results are returned as JSON text.

    use "pybridge"

    def main() needs Host, Stdio:
        let value = py_call('{"module":"statistics","call":"mean","args":[[2,4,6]]}')
        print(parse_f64(value))

Use `py_get(value, key)` for JSON objects and `py_at(value, index)` for arrays.
These return JSON text. Convert numbers with `parse_i32` or `parse_f64`,
and JSON strings with `json_unquote`. Use `json_quote` when placing a Romeo
string inside JSON.

## Chaining Python objects

A request can contain a list of steps. Name an intermediate object with `id`.
Refer to it with `{"$ref":"name"}` in arguments, or call a method with
`{"target":"name","call":"method"}`. The optional top-level `return` selects
a named result. The last step is returned by default. See
examples/python_numpy.romeo for a matrix example.

Only JSON-compatible results cross the bridge. NumPy arrays are converted to
lists, objects with to_dict are converted to dictionaries, and bytes are
returned as base64 objects. Python exceptions are reported to Romeo as
runtime errors. Python stdout is forwarded to the process's stderr.

Each py_call starts a Python process. Objects persist across steps in that
call. For long-running stateful workflows, put the workflow in a Python
module and call its entry point, or use the Python Session API to drive Romeo.
Modules in the current working directory can be imported. Installed Python
libraries and custom Python modules can provide functionality beyond the
built-in Romeo libraries.

## VS Code

Install the Romeo VSIX and choose **Romeo: Run Current File with Python** from
the command palette. Set `romeo.python.executable` to the desired interpreter
path when using a virtual environment.

## Compatibility

Python calls require the Wasm/Node host and the Host effect. The native C
backend does not support host calls or the new conversion builtins. Romeo
has its own static types and syntax. Python classes, generators, dictionaries
and dynamic objects can be used inside Python calls through JSON requests.
