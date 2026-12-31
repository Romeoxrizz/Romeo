# Romeo 1.1 guide

Romeo supports an optional indentation syntax, a responsive widget runtime,
local source packages and repeatable numeric benchmarks. The original
brace syntax remains available.

## Indentation

Use `def` at the top level to enable indentation syntax automatically.
You can also start the file with `#!romeo indent` to enable it explicitly.
Use spaces for blocks and a colon after a block header.

```text
#!romeo indent
def main() needs Stdio:
    for i in range(5):
        if i % 2 == 0:
            print(i)
```

Indented files support `def`, `elif`, `else`, `while`, `for`, `pass`,
single- and double-quoted strings, `#` comments and boolean words.
`range(stop)` and `range(start, stop)` are supported in for headers.
Declare variables with `let` and annotate types where needed. Romeo retains
its own type system, effect declarations and expression semantics.
Python libraries and arbitrary Python programs do not run directly.

## Generate an app

From the project directory, run one of these commands. Each output directory
must be new or empty.

```sh
node src/cli.js app examples/counter_app.romeo --target web -o counter-web
node src/cli.js app examples/counter_app.romeo --target mobile -o counter-pwa
node src/cli.js app examples/counter_app.romeo --target desktop -o counter-desktop
node src/cli.js app examples/counter_app.romeo --target android -o counter-android
node src/cli.js app examples/counter_app.romeo --target ios -o counter-ios
```

The web output can be opened in a browser. To try the mobile PWA locally,
serve its directory with `python3 -m http.server --directory counter-pwa 8080`
and visit http://localhost:8080. PWA installation depends on browser support.
The generated manifest and service worker support installation and offline use
when served from a suitable origin.

The desktop output includes an Electron shell. In that directory, run
`npm install --save-dev electron` followed by `npm start`. The Electron
runtime is a separate download and makes packaged desktop applications larger
than the generated web assets. See [Electron packaging](https://www.electronjs.org/docs/latest/tutorial/tutorial-packaging)
for distributable builds.

Android and iOS outputs contain web assets and a Capacitor configuration.
Their generated README describes installing the platform dependencies and
creating the native project. Android requires the Android development tools.
iOS requires macOS and Xcode. Native SDK builds were not tested here.
See [Capacitor setup](https://capacitorjs.com/docs/getting-started).

## UI contract

An app defines these functions in its entry file.

| Function | Result |
| --- | --- |
| `app_title()` | `str` |
| `app_label(state: i32)` | `str` |
| `app_action(state: i32, action: i32)` | `i32` |

Optional functions include `app_initial() -> i32`,
`app_button_count() -> i32`, `app_button_label(action: i32) -> str`,
`app_input_label() -> str` and `app_input(state: i32, value: str) -> i32`.
The state is a single integer in this prototype. Input strings are UTF-8.
See `examples/counter_app.romeo` and `examples/input_app.romeo`.

The JavaScript module `src/ui.js` also exports `text`, `button`, `input`,
`row`, `column`, `renderWidget` and `mountRomeoApp` for custom host
integrations. The generated app uses the default contract. More complex
screens can supply a custom view when embedding the runtime.

## Packages

Twenty bundled starter packages are available through top-level imports.

```text
use "math"
use "text"
fn main() needs { Stdio } {
    print(text_greet("Romeo"))
    print(math_gcd(48, 18))
}
```

```sh
node src/cli.js pkg list
node src/cli.js pkg add math --project my-project
node src/cli.js run examples/packages.romeo
```

Imports share a global namespace. Package functions use a prefix to reduce
name collisions. Local packages contain `romeo-package.json` and a source
file named by its `entry` field. Install one with
`node src/cli.js pkg add path/to/package --project my-project`.
The project stores installed sources under `.romeo/packages` and records
dependencies in `romeo.json`. Imports resolve installed packages first, then
bundled packages. Dependencies of a local package must also be available
in the project. There is no public registry or automatic version solver yet.

| Package | Starter functions |
| --- | --- |
| math | integer min, max, abs, clamp, gcd |
| stats | sum and mean for four integers |
| text | greeting, empty and prefix checks |
| units | temperature and distance conversions |
| geometry | circle area, rectangle area and perimeter |
| bits | even and odd checks |
| sequence | triangular numbers and factorial |
| format | pair and number formatting |
| vector2 | 2D vectors, dot product and scaling |
| matrix2 | 2×2 matrices and determinant |
| interpolate | linear interpolation and smoothstep |
| polynomial | linear, quadratic and cubic evaluation |
| search | linear and binary search in four-item arrays |
| sort | in-place insertion sort for four-item arrays |
| duration | seconds, minutes and hours |
| calendar | leap years and month lengths |
| finance | percentages, discounts and simple interest |
| color | RGB packing and channel extraction |
| grid | grid coordinates and bounds |
| counters | sum and count in four-item arrays |

Integer arithmetic uses the existing i32 semantics. Choose input ranges
appropriate to each calculation.

## Benchmarks

Use the paired harness to run equivalent workloads in Romeo/Wasm, JavaScript,
and Python on the same machine and capture raw timings with source hashes.

```sh
npm run bench:fair -- --samples 15 --warmups 4 --output benchmarks/my-machine.json
node tools/compare-bench.mjs benchmarks/my-machine.json
```

The workloads check identical results, warm up four times, and record all 15
samples per runtime in deterministic shuffled order. Compilation, Wasm
instantiation, and Python startup are excluded. Results depend on hardware,
runtime versions, and workload; a single machine’s result does not establish a
general speed advantage. The reported Wasm size excludes the host runtime.

## VS Code

Install the accompanying VSIX with **Extensions → Install from VSIX**.
The extension supports indentation highlighting, snippets, diagnostics and
running Romeo files, including local package imports in saved files.
