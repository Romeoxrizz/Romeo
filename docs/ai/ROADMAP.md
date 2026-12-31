# AI release status

Romeo 2.3 provides working educational CPU models and a bounded reverse-mode
autodiff tape. The code is in Romeo packages, and examples run through both
Wasm and the native C backend.

| Area | Available | Next |
| --- | --- | --- |
| Tensors | Runtime shape, rank 1–4, 256 elements | Dynamic storage, broadcasting, larger operations |
| Differentiation | Scalar add, multiply, subtract, ReLU, MSE | Tensor gradients, more operators, gradient checks |
| Networks | Small dense layers, SGD, Adam and AdamW | General layers, normalization, attention |
| Data | Bounded datasets, shuffle, minibatches | Streaming datasets, larger batches |
| GPU | Optional PyTorch host integration | Hardware validation and profiling |
| Transformers | Small PyTorch causal model and byte tokenizer | Checkpoints, standard tokenizers, larger models |
| Inference | Optional ONNX Runtime adapter | Real-model validation and deployment tools |
| Distributed | PyTorch DDP example | Multi-device and multi-machine verification |
| Tooling | AI lab notebook and CPU benchmark | CI with accelerators and reproducible model evaluations |

The optional PyTorch, ONNX and distributed paths require separately installed
runtimes. They were not executed in the release environment. Production
reliability and performance require representative workloads and hardware.
