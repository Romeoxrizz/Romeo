"""Parallel CPU jobs using separate Romeo sessions."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from romeo_lang import Session

model = Path(__file__).resolve().parent.parent / "examples" / "inference.romeo"


def predict(features):
    with Session.from_file(model) as program:
        return program.call("predict", features, [0.5, 0.2, 0.1, 0.3], 0.1)


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=2) as pool:
        print(list(pool.map(predict, [[1., 2., 3., 4.], [0., 1., 0., 1.]])))
