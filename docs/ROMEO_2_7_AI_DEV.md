# Romeo 2.7 AI developer preview

This release adds developer tools for a shorter, repeatable feedback loop when building
Romeo projects, including AI programs.

## Start a project

From the Romeo distribution directory, use Node.js to invoke the CLI.

```bash
node src/cli.js ai new my-ai
node src/cli.js run my-ai/main.romeo
node src/cli.js test my-ai/main.romeo
```

The starter includes a small training example and a gradient test. The training
example runs on the available Romeo runtime. GPU support depends on the existing
Python integration and the hardware and dependencies installed locally.

## Property testing

Functions named `prop_` with one or more scalar parameters and a bool result
are tested with deterministic generated inputs. Supported parameter types are
`i32`, `f64` and `bool`. Properties must be pure.

```bash
node src/cli.js test examples/ai_properties.romeo --seed 42 --cases 1000
node src/cli.js test examples/properties.romeo --seed 42 --cases 1000
```

Failures include a reduced example when possible and a replay argument.
Pass the JSON object printed by the tool to `--replay`. Shrinking is bounded
and may not find the globally smallest counterexample. Random tests do not
prove correctness.

## Incremental checks

```bash
node src/cli.js check examples/properties.romeo --incremental
```

Repeat the command to reuse a successful check. Changes to source units or
compiler JavaScript invalidate the cached result. Cache files live under
`.romeo/cache/check` in the project. If the directory cannot be written,
checking continues without caching.

## Benchmarks

```bash
node src/cli.js bench examples/properties.romeo --fn workload --iterations 1000
```

The benchmark measures repeated calls to a pure zero-argument scalar or void
function in a warm Wasm instance. Reported percentiles describe batch averages.
Compilation and instantiation are excluded. Compare equivalent workloads on
the same machine and record the runtime version before drawing conclusions.

## JSON codecs

```bash
node src/cli.js derive-json examples/json_record.template -o record.romeo
node src/cli.js run record.romeo
```

The generator adds encode and decode functions for local non-generic structs
with scalar fields. Use finite floating-point values when encoding JSON.
The output is a new source file and existing files are not overwritten.

`derive-eq` adds an `eq_Type(a, b)` helper for each local non-generic struct
with scalar fields. This keeps comparisons explicit while generating the field
checks from the type declaration:

```bash
node src/cli.js derive-eq examples/record.romeo -o record.eq.romeo
```

## Defaults and JSON Schema

`derive-default` generates explicit `default_Type()` constructors for scalar
fields (`0`, `0.0`, `false`, and the empty string). Romeo does not silently
initialize structs; callers opt in by calling the generated function.

```bash
node src/cli.js derive-default examples/record.romeo -o record.defaults.romeo
```

`derive-schema` generates `schema_Type() -> str` functions that return a
JSON Schema 2020-12 object schema. Every declared field is required and extra
properties are rejected. The generated schema is ordinary JSON embedded in
reviewable Romeo source.

```bash
node src/cli.js derive-schema examples/record.romeo -o record.schema.romeo
```

Both generators currently support local, non-generic structs with scalar
fields. They reject unsupported types and name collisions rather than
generating partial output. CLI generation refuses to overwrite an existing
output file.

## Scope

These tools complement the existing AI libraries and Python integration.
Performance results are workload-specific and are documented with their measurement
method. A self-hosted compiler and production-scale GPU performance remain separate
engineering milestones.
