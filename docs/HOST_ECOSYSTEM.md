# Host ecosystem

Romeo includes 58 native source packages. Python host applications can use
installed Python libraries alongside Romeo functions through the Python bridge.
JavaScript host applications can use their installed modules alongside generated
Romeo WebAssembly modules.

Discover the Python libraries on your machine with

    PYTHONPATH=integrations/python python3 -m romeo_lang
    PYTHONPATH=integrations/python python3 -m romeo_lang numpy --json

The catalog reports standard-library module names and installed distribution
metadata. Counts vary by machine. Entries are host libraries, and some
standard-library modules may be unavailable on a particular platform.
Installing a Python library does not make it directly importable in Romeo
source. Call it from Python and pass values to a Romeo Session.

See integrations/python/app_starters for CSV and HTTP examples and
integrations/python/examples for NumPy and C++ examples. The bridge currently
supports scalar values and fixed-size numeric or boolean arrays.

## Calling JavaScript libraries from Romeo

Romeo can call synchronous JavaScript functions through a host map.
The function receives a JSON value and returns a JSON value. The Romeo
result is JSON text. Declare the Host effect on functions that make calls.

    fn distance() -> str needs { Host } {
      host_call("distance", "{\"x\":3,\"y\":4}")
    }

Run the included example with

    node src/cli.js run examples/host/demo.romeo --host examples/host/functions.mjs

A host module exports a default object of named functions. Those functions
can wrap installed npm libraries or Node built-ins. For generated JavaScript
modules, pass the same map to `loadRomeo({ host })`. The bundled browser host
supports text files supplied as strings or `File`/`Blob` objects, with
read/write/list/remove operations over a virtual file set. Romeo event handlers
bind DOM events to bounded queues and poll them with synchronous host calls;
JavaScript must still drive Romeo after an event arrives. Writes stay in memory
and can be collected with `file_snapshot` for download or persistence by the
embedding application. HTTP responses are fetched before Romeo runs because
host calls are synchronous. See `src/browser-stdlib.js` for the host API.

The Node standard host provides confined filesystem operations, prepared HTTP,
an allowlisted process runner, and SQLite through `node:sqlite`. Browser file
access uses the supplied virtual file set; it does not prompt for or write to
the user's disk directly.

The Python bridge remains a Python-to-Romeo interface. It does not currently
dispatch host_call to Python libraries. The native package catalog is separate
from external libraries and their availability depends on the host.
