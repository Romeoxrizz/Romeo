# Romeo 1.2: Python and numerical integration

Romeo provides a Python bridge for calling compiled WebAssembly functions.
The bridge uses a persistent Node worker, so a session compiles once and
can call the resulting functions repeatedly. Python and Node are required.

## Start here

From the Romeo project directory, run

```sh
PYTHONPATH=integrations/python python3 integrations/python/examples/inference.py
```

On Windows, set `PYTHONPATH` to the absolute `integrations/python` directory
using your shell's environment syntax. You can also install the Python package
with `python -m pip install -e integrations/python`. If the Python package
cannot locate the checkout, set `ROMEO_HOME` to the project directory.

```python
from romeo_lang import Session

source = """
def add(a: i32, b: i32) -> i32:
    a + b
"""

with Session(source) as program:
    print(program.call("add", 2, 3))
```

The bridge supports `i32`, `f64`, `bool`, `str`, void returns and
fixed-length arrays of numeric or boolean values. Functions need explicit
parameter types and return types for non-void results. Generic functions,
structs and enums are currently outside the Python calling interface.
Use `Session.from_file(path)` for files containing package imports.
`program.functions` lists callable signatures. Printed lines from a call
are available in `program.last_output`. Use `program.call_many(name, rows)`
to send multiple argument rows in one worker round trip.

## Numerical and AI examples

The bundled `ml` package includes dot products, a linear prediction,
ReLU and mean squared error for small fixed-size vectors.

```text
use "ml"
def predict(features: [f64; 4], weights: [f64; 4], bias: f64) -> f64:
    ml_relu(ml_linear4(features, weights, bias))
```

See `integrations/python/examples/inference.py` for a complete call and
`batch_inference.py` for a batch example.
The optional `numpy_inference.py` example accepts NumPy arrays via
`tolist()` when NumPy is installed. The bridge copies values between Python,
JSON and WebAssembly. Large batches can spend more time on conversion than
on computation. The current examples use CPU floating-point operations and
do not provide GPU training or a replacement for PyTorch.

## C and C++ integration

The `integrations/cpp` example exposes a C-compatible function from a C++
shared library. Python calls it with `ctypes` and passes its result to Romeo.

```sh
cmake -S integrations/cpp -B build/features
cmake --build build/features
```

Run `integrations/python/examples/cpp_inference.py` with the path to the
resulting shared library as its argument. The filename and location depend
on the operating system and build configuration. Direct C++ calls into
Romeo require a separate WebAssembly host integration.

## Portability and size

The bridge uses standard Python libraries and Node's WebAssembly runtime.
The source is intended for Windows, macOS and Linux with compatible runtimes.
Testing for this release was performed on Linux. The Node runtime is a separate
dependency. Generated Wasm and application assets can be small, while the
host runtime and platform SDKs add to the total installation size.

## Language and packages

Romeo retains optional Python-style indentation, `def`, `elif`, `range`
headers and `#` comments. Type annotations and `let` declarations follow
Romeo's rules. The project includes 21 local starter packages. Use
`node src/cli.js pkg list` to see them. Package authoring and app generation
are covered in the [1.1 guide](ROMEO_1.1_GUIDE.md).

The project includes tests, examples and a VS Code extension. Run
`PYTHONPATH=integrations/python python3 integrations/python/test_bridge.py`
to test the bridge. Use `npm run bench` for numeric timing and
`npm test` for the compiler suite.

## Application starters

The `integrations/python/app_starters` directory includes a CSV prediction
pipeline and a local HTTP prediction API. Run them with the same Python
bridge configuration described above. Python hosts can also use their own
installed libraries alongside Romeo.
