from pathlib import Path
from romeo_lang import Session

identity = [float(r == c) for r in range(4) for c in range(4)]
with Session.from_file(Path(__file__).with_name("tensors.romeo")) as program:
    print(program.call("predict", identity, [-1.0, 2.0, -3.0, 4.0]))
