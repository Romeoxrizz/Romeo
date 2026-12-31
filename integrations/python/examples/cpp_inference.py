"""Pass a C++ feature into a Romeo model. Supply the shared library path."""
import ctypes
from pathlib import Path
import sys
from romeo_lang import Session

library = ctypes.CDLL(str(Path(sys.argv[1]).resolve()))
library.scale_feature.argtypes = [ctypes.c_double, ctypes.c_double]
library.scale_feature.restype = ctypes.c_double

features = [library.scale_feature(x, 0.5) for x in [1.0, 2.0, 3.0, 4.0]]
with Session.from_file(Path(__file__).with_name("inference.romeo")) as model:
    print("Prediction:", model.call("predict", features, [0.5, 0.2, 0.1, 0.3], 0.1))
