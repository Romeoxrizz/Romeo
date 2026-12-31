import importlib.util
import shutil
import unittest


@unittest.skipUnless(importlib.util.find_spec("torch") and shutil.which("nvcc"),
                     "PyTorch and CUDA toolkit are required")
class CudaOpsTests(unittest.TestCase):
    def test_forward_and_backward(self):
        import torch
        if not torch.cuda.is_available():
            self.skipTest("CUDA device unavailable")
        from romeo_lang.cuda_ops import cuda_elementwise
        for op in ("add", "mul", "relu"):
            a = torch.randn(128, device="cuda", requires_grad=True)
            b = torch.randn(128, device="cuda", requires_grad=True)
            actual = cuda_elementwise(a, b if op != "relu" else None, op=op)
            expected = a + b if op == "add" else a * b if op == "mul" else a.relu()
            torch.testing.assert_close(actual, expected)
            params = (a,b) if op != "relu" else (a,)
            got = torch.autograd.grad(actual.sum(), params)
            want = torch.autograd.grad(expected.sum(), params)
            for x,y in zip(got,want):
                torch.testing.assert_close(x,y)
