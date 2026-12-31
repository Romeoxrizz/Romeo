"""Record a reproducible local CUDA causal-model benchmark using PyTorch."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--model", type=Path)
    parser.add_argument("--tokens", type=Path)
    parser.add_argument("--precision", choices=["fp32", "bf16"], default="bf16")
    parser.add_argument("--new-tokens", type=int, default=32)
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    try:
        import torch
    except ImportError:
        print(json.dumps({"status": "blocked", "reason": "PyTorch is not installed"}))
        return 2
    if not torch.cuda.is_available():
        print(json.dumps({"status": "blocked", "reason": "CUDA is unavailable",
                          "device_count": torch.cuda.device_count(), "torch": torch.__version__}))
        return 2
    devices = [{"name": torch.cuda.get_device_name(i),
                "memory_bytes": torch.cuda.get_device_properties(i).total_memory}
               for i in range(torch.cuda.device_count())]
    if args.probe:
        print(json.dumps({"status": "available", "devices": devices, "torch": torch.__version__}))
        return 0
    if not args.model or not args.tokens or not (args.model / "config.json").is_file() or not args.tokens.is_file():
        parser.error("Provide a local model directory with config.json and a tokens .npy file")
    if args.new_tokens < 1 or args.runs < 1:
        parser.error("Token and run counts must be positive")
    root = Path(__file__).resolve().parents[1]
    command = [sys.executable, str(root / "integrations/python/examples/bench_causal_lm.py"),
               "--model", str(args.model.resolve()), "--tokens", str(args.tokens.resolve()),
               "--device", "cuda", "--precision", args.precision, "--new-tokens", str(args.new_tokens),
               "--runs", str(args.runs)]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        print(result.stderr, file=sys.stderr)
        return result.returncode
    print(json.dumps({"status": "measured", "platform": platform.platform(),
                      "devices": devices, "cuda": torch.version.cuda,
                      "model_config_sha256": digest(args.model / "config.json"),
                      "tokens_sha256": digest(args.tokens), "measurement": json.loads(result.stdout),
                      "limitations": "Single-device PyTorch inference; model weights are not hashed. "
                                     "Independent replication and training measurements remain necessary."}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
