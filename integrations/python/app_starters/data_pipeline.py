"""CSV-to-prediction pipeline using the standard library and Romeo."""
import csv
from pathlib import Path
from romeo_lang import Session

HERE = Path(__file__).resolve().parent
MODEL = HERE.parent / "examples" / "inference.romeo"


def predict_rows(rows, model):
    arguments = [([float(row[key]) for key in ("a", "b", "c", "d")],
                  [0.5, 0.2, 0.1, 0.3], 0.1) for row in rows]
    return model.call_many("predict", arguments)


if __name__ == "__main__":
    with (HERE / "features.csv").open(newline="", encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    with Session.from_file(MODEL) as model:
        print(predict_rows(rows, model))
