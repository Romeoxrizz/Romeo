from pathlib import Path
from romeo_lang import Session

rows = [
    [[1.0, 2.0, 3.0, 4.0], [0.5, 0.2, 0.1, 0.3], 0.1],
    [[0.0, 1.0, 0.0, 1.0], [0.5, 0.2, 0.1, 0.3], 0.1],
]
with Session.from_file(Path(__file__).with_name("inference.romeo")) as model:
    print(model.call_many("predict", rows))
