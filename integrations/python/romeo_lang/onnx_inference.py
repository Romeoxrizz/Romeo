"""Optional ONNX Runtime inference for models exported by other frameworks."""
import importlib


class OnnxModel:
    def __init__(self, path, *, providers=None):
        try:
            ort = importlib.import_module("onnxruntime")
            self._numpy = importlib.import_module("numpy")
        except ImportError as exc:
            raise RuntimeError("Install onnxruntime and numpy for ONNX inference") from exc
        self.session = ort.InferenceSession(str(path), providers=providers or ["CPUExecutionProvider"])
        self.inputs = [item.name for item in self.session.get_inputs()]
        self.outputs = [item.name for item in self.session.get_outputs()]

    def predict(self, inputs):
        """Run named inputs. Supply arrays with the dtype expected by the model."""
        if set(inputs) != set(self.inputs):
            raise ValueError("Expected inputs: " + ", ".join(self.inputs))
        values = {name: self._numpy.asarray(value) for name, value in inputs.items()}
        results = self.session.run(self.outputs, values)
        return dict(zip(self.outputs, results))
