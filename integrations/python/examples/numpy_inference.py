"""Optional example requiring NumPy."""
from pathlib import Path
import numpy as np
from romeo_lang import Session

features = np.array([1, 2, 3, 4], dtype=np.float64)
weights = np.array([0.5, 0.2, 0.1, 0.3], dtype=np.float64)
with Session.from_file(Path(__file__).with_name("inference.romeo")) as model:
    print("Prediction:", model.call("predict", features, weights, 0.1))
