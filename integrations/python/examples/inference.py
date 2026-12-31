from pathlib import Path
from romeo_lang import Session

with Session.from_file(Path(__file__).with_name("inference.romeo")) as model:
    result = model.call("predict", [1.0, 2.0, 3.0, 4.0], [0.5, 0.2, 0.1, 0.3], 0.1)
    print("Prediction:", result)
