# Romeo 2.4 AI scaling preview

## Dynamic tensors

The tensorhost package exposes a CPU host with runtime shapes up to rank 16.
The default per-tensor limit is 16,777,216 float64 elements. Set
`maxElements` when constructing the host to change that limit. Intermediate
tensors and gradients also consume memory. This backend uses JavaScript
typed arrays and CPU loops.

    node src/cli.js run examples/large_tensors.romeo --host examples/host/tensors.mjs

Operations include broadcasting add/multiply, matrix multiplication, reductions,
transpose, gather, concatenation, RMS normalization, RoPE, causal softmax,
SiLU and cross entropy. Reverse-mode gradients are available for these
operations. Use tensor_release or tensor_prune to drop handles and tensor_clear
to release the host's handle table. Computation graphs retain their parents
until the graph is discarded.

## Causal transformer

    node src/cli.js run examples/train_transformer.romeo --host examples/host/transformer.mjs

The example trains a small CPU transformer through Romeo host calls. It uses
multi-head causal attention, rotary positions, RMSNorm, gated feed-forward
layers, tied embeddings and AdamW. The model supports checkpoint export and
restoration through createTransformer/loadTransformer in src/transformer.js.
Checkpoints contain weights and configuration, not optimizer state.
Generation recomputes the context and does not use a KV cache.

## CUDA operations

The optional Python package contains native CUDA forward/backward kernels for
float32 contiguous elementwise add, multiply and ReLU. Install a compatible
PyTorch build, CUDA toolkit and C++ compiler. The extension compiles on first
use through PyTorch's extension loader.

    from romeo_lang.cuda_ops import cuda_elementwise
    result = cuda_elementwise(a, b, op="mul")

These kernels are separate from the JavaScript CPU transformer. PyTorch
transformer operations can use CUDA through the existing Python adapter.
The custom CUDA kernels were not compiled or run on a GPU in this environment.

## Distributed CPU training

    node tools/distributed-ai.mjs 2 300
    node tools/distributed-ai.mjs 4 300

Workers independently execute Romeo/Wasm gradient calculations. The coordinator
averages shard gradients and updates the shared parameters. Each run compares
its result with a serial reference. The included 2- and 4-worker runs matched
the reference. This is single-machine CPU parallel training. Multi-machine
and multi-GPU verification remain pending. The optional PyTorch DDP example
is described in START_HERE.md.

## Benchmarks

    python3 integrations/python/examples/bench_onnx.py --sample-iris
    python3 integrations/python/examples/bench_onnx.py --model model.onnx --inputs inputs.npz
    npm run bench:ai

The ONNX benchmark uses a locally installed runtime sample for the first
command. Supply representative model inputs for meaningful production results.
It reports warmed latency percentiles. Results in benchmarks/ record the
local environment and cover a small sample model and synthetic distributed
regression. They do not establish large-model throughput.
