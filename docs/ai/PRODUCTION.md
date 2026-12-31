# Romeo 2.5 scale workflow

## What was verified

A two-rank CPU DDP run trained a tiny causal model, saved at step 3, and
resumed to step 5. Its model tensors and RNG state matched an uninterrupted
run exactly. See benchmarks/scale-ddp-cpu.json and run

    python tools/verify_cpu_scale.py

This requires PyTorch 2.8, Transformers 4.57.3 and NumPy.

The large-v3 speech benchmark used the public Systran CTranslate2 checkpoint
at revision edaa852ec7e145841d8ffdb056a99866b5f0a478, locally quantized to
int8_float32. The first 12 rows of the clean validation subset were used.
See benchmarks/whisper-large-v3-int8-cpu.json for timings and per-item results.
The original checkpoint exceeded available memory during inference here.

The speech data is derived from LibriSpeech by Vassil Panayotov, Guoguo Chen,
Daniel Povey and Sanjeev Khudanpur, distributed under CC BY 4.0.
See https://www.openslr.org/12/ and https://creativecommons.org/licenses/by/4.0/.
The benchmark used https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy
at revision 5be91486e11a2d616f4ec5db8d3fd248585ac07a.
The small subset and simple word normalization limit interpretation of WER.
Model weights and audio are excluded from the release archive.

## Reproduce speech inference

Use a separate environment with faster-whisper 1.2.1, CTranslate2 4.9.5,
PyAV 16.1.0, NumPy and PyArrow. Obtain the local model and dataset separately.
Include config.json, tokenizer.json, vocabulary.json and preprocessor_config.json
with model.bin. The large-v3 model uses 128 mel features.

    python tools/quantize_whisper_ct2.py /path/to/large-v3 /path/to/empty-int8-dir
    python integrations/python/examples/bench_whisper.py --model /path/to/int8-dir --parquet /path/to/validation.parquet --samples 12 --threads 4 --compute int8_float32

The quantizer uses private CTranslate2 specification APIs and is limited to
Whisper binary version 6, revision 3. Validate outputs for your workload.

## GPU training

Install a CUDA-enabled PyTorch 2.8 build appropriate for your hardware,
Transformers 4.57.3 and NumPy. Provide a local Hugging Face causal-model
directory and a NumPy integer array shaped [examples, sequence_length].
The runner reads the token array with memory mapping. Each example needs
at least two tokens. The model vocabulary must cover all token IDs.

    export PYTHONPATH=integrations/python
    torchrun --standalone --nproc-per-node=2 -m romeo_lang.scale_train \
      --model /models/local-lm --tokens /data/tokens.npy --output /checkpoints/run1 \
      --strategy fsdp --device cuda --precision bf16 --batch-size 1 --accumulate 8 --steps 100

Use the same arguments and add `--resume` to continue. Increase `--steps`
for the desired total. The checkpoint directory must be shared by all ranks.
Resume currently requires the same world size, data/model paths, batch settings,
precision and learning rate. Fresh runs require an empty output directory.

Run the hardware smoke test first

    python tools/verify_gpu_scale.py --precision bf16

The test requires two CUDA devices. FSDP, NCCL, CUDA mixed precision and
multi-GPU resume were not verified in the release environment. Rank zero
loads the pretrained weights in float32 on CPU. Budget host RAM accordingly.
Gradient accumulation with FSDP can increase memory use. Measure the actual
model and batch size before a long run.

## Causal model inference benchmark

    python integrations/python/examples/bench_causal_lm.py --model /models/local-lm --tokens /data/prompts.npy --device cuda --precision bf16 --new-tokens 32

The benchmark measures model loading, warmed prefill, cached generation
throughput and peak GPU allocation. It loads the model onto one device.
A CPU smoke run used a randomly initialized small model. GPU inference
and large causal-LM checkpoints remain unverified here.
