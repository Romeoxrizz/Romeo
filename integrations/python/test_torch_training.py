import importlib.util
import unittest
from unittest.mock import patch
from romeo_lang import torch_training


class TrainingTests(unittest.TestCase):
    def test_missing_dependency_has_clear_error(self):
        with patch.object(torch_training.importlib, "import_module", side_effect=ImportError):
            with self.assertRaisesRegex(RuntimeError, "Install PyTorch"):
                torch_training.training_device()

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch is optional")
    def test_cpu_training(self):
        import torch
        model = torch.nn.Linear(1, 1)
        history = torch_training.train(
            model, [(torch.tensor([[1.0]]), torch.tensor([[2.0]]))],
            torch.nn.MSELoss(), lambda params: torch.optim.SGD(params, lr=0.1),
            epochs=3, device="cpu")
        self.assertEqual(len(history), 3)
        self.assertEqual(tuple(torch_training.predict(model, [[1.0]], device="cpu").shape), (1, 1))


if __name__ == "__main__":
    unittest.main()
