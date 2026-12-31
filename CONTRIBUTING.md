# Contributing to Romeo

Run `npm test` from the project root. Python bridge tests can be run with
`PYTHONPATH=integrations/python python3 -m unittest discover -s integrations/python`.

For a compiler change, add a focused test in test/ and include an example
when syntax or behavior changes. For a package, add a directory under packages/
with a romeo-package.json manifest and src.romeo entry. Include a test of
the package's behavior.

Use the benchmark commands in docs/ROMEO_2_0_PREVIEW.md to record performance
changes. Report the host platform and runtime version alongside results.
