# Learn AI with Romeo

## 1. Run a model

From the Romeo source directory, install Node.js and run

    node src/cli.js test examples/ai_checks.romeo
    node src/cli.js run examples/ai_linear.romeo
    node src/cli.js run examples/ai_dense.romeo

The linear example learns a slope and intercept from four observations.
The dense example trains a two-unit ReLU hidden layer and a linear output.
The reported loss is mean squared error on the training observations.

A C11 compiler can also build the dense example

    node src/cli.js native examples/ai_dense.romeo -o ai-dense
    ./ai-dense

On Windows, use an executable name ending in .exe.

## 2. Understand gradients

The autodiff package records operations on a tape. Each node has a value
and a gradient. Backward propagation starts at the selected loss and
accumulates derivatives into its inputs.

    use "autodiff"

    fn example() -> f64 {
      let tape = ai_tape_new()
      let x = ai_var(tape, 3.0)
      let y = ai_mul(tape, x, x)
      let ok = ai_backward(tape, y)
      tape.grad[x]
    }

The result is 6.0. Node IDs are valid only on their original tape until
it is reset. Operations return -1 if the tape is full or an input is invalid.
Check returned IDs before indexing. Backward returns false for an invalid loss.

## 3. Train a network

Read examples/ai_dense.romeo alongside packages/aidense/src.romeo.
Weights and biases are tape nodes. The forward pass creates new nodes,
the loss combines predictions, backward calculates gradients, and SGD
updates the parameters. Rebuild the tape each epoch while retaining the
parameter values. For Adam and AdamW, keep one AiAdam state per parameter
across epochs, as shown in examples/ai_linear.romeo for Adam.

## 4. Work with tensors and batches

The aitensor package supports runtime shapes of rank 1 through 4 and up to
256 f64 elements. Tensor operations include addition, elementwise
multiplication, scaling, reshape, ReLU, sum and rank-2 matrix multiplication.
An invalid tensor has rank zero. Data is stored row-major.

The aidata package supports up to 64 rows, 4 features per row and 16 rows per
batch. Set features and labels, optionally call ai_dataset_shuffle with a
seed, and consume batches with ai_dataset_next until count is zero.
Call ai_dataset_reset to restart the current order.

## 5. Use an accelerator

The optional Python integration runs PyTorch on CPU, CUDA or MPS.
Install a PyTorch build for your platform, then run

    PYTHONPATH=integrations/python python3 integrations/python/examples/train_torch.py --device cuda
    PYTHONPATH=integrations/python python3 integrations/python/examples/train_transformer.py examples/ai_corpus.txt --device cpu

The transformer is a small causal byte-token model for learning. The
Python host handles PyTorch operations. The Romeo CPU tape does not
execute GPU kernels. Accelerator execution requires compatible hardware
and a working PyTorch installation.

## 6. Measure and experiment

    npm run bench:ai

This requires a C compiler. It checks that native and Wasm training losses
agree and reports median times. Native timing includes process startup,
while Wasm timing measures the function call. Both exclude compilation.

Try changing the learning rate, hidden weights or training data in
ai_dense.romeo. Keep a separate validation set when assessing generalization.
The accompanying ai_lab.ipynb runs the examples from a local notebook.

## Current limits

The Romeo tape holds 512 scalar nodes and the dense helper supports up to
four inputs and outputs per layer. The tensor operations are CPU operations
with bounded storage. Native compilation supports structs and arrays but
still excludes enums, generic code and string values. GPU training,
transformers and language-model inference use the optional PyTorch host.
Production-scale distributed training, general model interchange, large
datasets, native GPU kernels and mature model deployment are future work.

## Optional model interchange and distributed training

For an existing ONNX model, install onnxruntime and numpy and use
`romeo_lang.onnx_inference.OnnxModel` from Python. Pass a dictionary of
model input names to arrays with the required dtype. The adapter returns
a dictionary of output arrays. Model execution uses ONNX Runtime.

The PyTorch DDP example can run on two local CPU processes

    PYTHONPATH=integrations/python torchrun --standalone --nproc-per-node=2 integrations/python/examples/distributed_train.py --device cpu

For compatible multi-GPU Linux systems, select `--device cuda` and set
the process count to the number of GPUs. Multi-machine runs require
a configured PyTorch distributed environment. These optional examples
require their respective runtimes and have not been verified here.
