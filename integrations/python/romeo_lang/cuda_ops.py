"""Optional native CUDA elementwise kernels with PyTorch autograd."""
from functools import lru_cache
from pathlib import Path
from .torch_training import _torch


@lru_cache(maxsize=1)
def _functions():
    torch = _torch()
    if not torch.cuda.is_available():
        raise RuntimeError("A working CUDA device and CUDA toolkit are required")
    from torch.utils.cpp_extension import load
    root = Path(__file__).parent / "csrc"
    extension = load(name="romeo_elementwise_cuda",
                     sources=[str(root / "elementwise.cpp"), str(root / "elementwise.cu")],
                     with_cuda=True, verbose=False)

    class Elementwise(torch.autograd.Function):
        @staticmethod
        def forward(ctx, a, b, op):
            ctx.save_for_backward(a, b)
            ctx.op = op
            return extension.forward(a, b, op)

        @staticmethod
        def backward(ctx, grad):
            a, b = ctx.saved_tensors
            da, db = extension.backward(grad.contiguous(), a, b, ctx.op)
            return da, db, None

    return Elementwise


def cuda_elementwise(a, b=None, *, op="add"):
    """Float32 contiguous equal-shape CUDA tensors. Supported ops are add, mul, relu."""
    ops = {"add": 0, "mul": 1, "relu": 2}
    if op not in ops:
        raise ValueError("Unknown operation: " + op)
    if op != "relu" and b is None:
        raise ValueError("A second tensor is required")
    if b is None:
        b = a
    return _functions().apply(a, b, ops[op])
