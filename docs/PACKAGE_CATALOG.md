# Bundled package catalog

These local packages contain source code for the listed operations. Open each
package’s src.romeo for signatures and input conventions.

| Package | Description |
| --- | --- |
| approx | Floating point comparison helpers |
| arithmetic | Integer arithmetic helpers |
| arrays8 | Eight item integer array helpers |
| audio | Audio sample mixing and gain |
| bezier | Bezier curve evaluation |
| bitmath | Integer bit-like arithmetic using powers of two |
| bits | Integer parity checks |
| calendar | Calendar calculations |
| classification | Small classification helpers |
| clock | Clock time conversions |
| collision2d | Axis-aligned 2D collision tests |
| color | RGB channel calculations |
| combinatorics | Counting arrangements and selections |
| complex | Complex number arithmetic |
| coordinates | Coordinate and screen transformations |
| counters | Array counts and sums |
| csvmath | Tabular numeric aggregation |
| digits | Decimal digit operations |
| duration | Duration conversions |
| easing | Animation easing curves |
| filters | Finite impulse response filters |
| finance | Financial arithmetic |
| format | Text and number formatting |
| fractions | Fraction representation and arithmetic |
| geometry | Circle and rectangle geometry |
| grid | Grid coordinates |
| interpolate | Interpolation and smoothstep |
| inventory | Stock movement calculations |
| kinematics | Constant acceleration motion |
| layout | Simple interface layout calculations |
| losses | Regression loss functions |
| math | Integer arithmetic, clamping and GCD |
| matrix2 | Two by two matrices |
| matrix3 | Three by three matrices in row-major arrays |
| ml | Machine learning inference and loss helpers |
| normalization | Numeric normalization |
| optimizer | Simple gradient descent updates |
| pagination | Page counts and offsets |
| parsing | Simple decimal digit conversion helpers |
| physics | Elementary mechanics formulas |
| polynomial | Polynomial evaluation |
| powers | Integer powers and floating point square roots |
| probability | Basic probability calculations |
| ranges | Interval calculations |
| regression | Simple linear regression helpers |
| scoring | Game scoring and weighted points |
| search | Linear and binary array search |
| sequence | Factorials and triangular numbers |
| signal | Signal processing scalar helpers |
| sort | Insertion sorting |
| stats | Four-value sums and means |
| strings | Byte-oriented string helpers |
| tasks | Structured Node worker execution for scalar Romeo Wasm functions |
| tensor4 | CPU vector and 4x4 matrix operations |
| text | Greeting and string predicates |
| units | Temperature and distance conversions |
| variance | Population variance for four values |
| vector2 | Two dimensional vectors |
| vector3 | Three dimensional vector operations |
| vectors4 | Four component vector arithmetic |

Use `node src/cli.js pkg search QUERY` to search descriptions,
and `node src/cli.js pkg info NAME` for manifest details.
Local packages can be installed with `pkg add PATH --project DIR`.
The catalog is bundled locally and has no hosted registry.
