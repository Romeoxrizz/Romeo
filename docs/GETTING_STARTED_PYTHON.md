# Getting started from Python

## Lesson 1

Write a function in `add.romeo`.

```text
def add(a: i32, b: i32) -> i32:
    a + b
```

Call it from Python after configuring the bridge as described in the
[Python guide](ROMEO_1.2_GUIDE.md).

```python
from romeo_lang import Session

with Session.from_file("add.romeo") as program:
    print(program.call("add", 10, 20))
```

## Lesson 2

Use a fixed-size numeric array.

```text
use "ml"

def score(x: [f64; 4], weights: [f64; 4]) -> f64:
    ml_dot4(x, weights)
```

The Python bridge accepts lists, tuples and NumPy arrays convertible
with `tolist()`. Match the array length in the Romeo type.

## Lesson 3

Explore app generation and local packages in the
[app and language guide](ROMEO_1.1_GUIDE.md).
