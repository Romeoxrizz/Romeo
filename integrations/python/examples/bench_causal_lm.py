"""Benchmark cached autoregressive inference on a local causal LM checkpoint."""
import argparse
import json
import platform
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True)
    parser.add_argument("--tokens", required=True, help="Integer .npy array [batch, prompt_length]")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    parser.add_argument("--precision", choices=["fp32", "bf16"], default="bf16")
    parser.add_argument("--new-tokens", type=int, default=32)
    parser.add_argument("--warmup", type=int, default=2)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--random-init", action="store_true", help="Smoke test only")
    args = parser.parse_args()
    if min(args.new_tokens, args.runs) < 1 or args.warmup < 0 or not Path(args.model).is_dir():
        parser.error("Local model and positive token/run counts are required")
    import numpy as np
    import torch
    from transformers import AutoConfig, AutoModelForCausalLM
    if args.device == "cuda" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable")
    if args.precision == "bf16" and args.device == "cuda" and not torch.cuda.is_bf16_supported():
        parser.error("CUDA device does not support bf16")
    dtype = torch.float32 if args.precision == "fp32" else torch.bfloat16
    device = torch.device(args.device)
    data = np.load(args.tokens, allow_pickle=False)
    if data.ndim != 2 or min(data.shape) < 1 or data.dtype.kind not in "iu":
        parser.error("Tokens must be a nonempty integer matrix")
    def sync():
        if device.type == "cuda":
            torch.cuda.synchronize(device)
    sync()
    start = time.perf_counter()
    if args.random_init:
        config = AutoConfig.from_pretrained(args.model, local_files_only=True)
        model = AutoModelForCausalLM.from_config(config).to(dtype=dtype)
    else:
        model = AutoModelForCausalLM.from_pretrained(args.model, local_files_only=True, torch_dtype=dtype)
    model.to(device).eval()
    prompt = torch.as_tensor(data.astype(np.int64), device=device)
    sync()
    load_seconds = time.perf_counter() - start
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats(device)
    def run():
        sync()
        start = time.perf_counter()
        output = model(input_ids=prompt, use_cache=True)
        token = output.logits[:, -1:].argmax(dim=-1)
        sync()
        prefill = time.perf_counter() - start
        cache = output.past_key_values
        for _ in range(args.new_tokens - 1):
            output = model(input_ids=token, past_key_values=cache, use_cache=True)
            token = output.logits[:, -1:].argmax(dim=-1)
            cache = output.past_key_values
        sync()
        return prefill, time.perf_counter() - start
    with torch.inference_mode():
        for _ in range(args.warmup):
            run()
        results = [run() for _ in range(args.runs)]
    prefill = float(np.median([x[0] for x in results]))
    total = float(np.median([x[1] for x in results]))
    print(json.dumps({"model": str(Path(args.model).resolve()), "random_init": args.random_init,
                      "device": args.device, "precision": args.precision, "torch": torch.__version__,
                      "platform": platform.platform(), "prompt_shape": list(data.shape),
                      "new_tokens": args.new_tokens, "warmup": args.warmup, "runs": args.runs,
                      "load_seconds": load_seconds, "median_prefill_seconds": prefill,
                      "median_total_seconds": total, "generated_tokens_per_second": data.shape[0]*args.new_tokens/total,
                      "peak_gpu_bytes": torch.cuda.max_memory_allocated(device) if device.type == "cuda" else 0}, indent=2))


if __name__ == "__main__":
    main()
