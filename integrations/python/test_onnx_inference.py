import importlib.util
from pathlib import Path
import unittest


@unittest.skipUnless(importlib.util.find_spec("onnxruntime") and importlib.util.find_spec("numpy"),
                     "ONNX Runtime and NumPy are optional")
class OnnxTests(unittest.TestCase):
    def test_runtime_sample(self):
        import numpy as np
        import onnxruntime as ort
        from romeo_lang.onnx_inference import OnnxModel
        path = Path(ort.__file__).parent / "datasets" / "logreg_iris.onnx"
        if not path.is_file():
            self.skipTest("Runtime sample model is not installed")
        model = OnnxModel(path)
        output = model.predict({"float_input": np.array([[5.1,3.5],[4.9,3.0],[4.7,3.2]], dtype=np.float32)})
        self.assertEqual(output["label"].shape, (3,))
