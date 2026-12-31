"""Run a two-GPU FSDP smoke test when two CUDA devices are available."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--precision", choices=["fp32", "bf16"], default="fp32")
    args = parser.parse_args()
    try:
        import torch
    except ImportError:
        print(json.dumps({"status": "blocked", "reason": "PyTorch is not installed"}))
        return 2
    if not torch.cuda.is_available() or torch.cuda.device_count() < 2:
        print(json.dumps({"status": "blocked", "reason": "Two CUDA devices are required",
                          "device_count": torch.cuda.device_count()}))
        return 2
    root = Path(__file__).resolve().parents[1]
    env = os.environ.copy()
    env["PYTHONPATH"] = str(root / "integrations/python") + os.pathsep + env.get("PYTHONPATH", "")
    with tempfile.TemporaryDirectory(prefix="romeo-gpu-smoke-") as temp:
        data = Path(temp)
        subprocess.run([sys.executable, str(root / "integrations/python/examples/make_scale_smoke.py"), temp],
                       check=True, env=env)
        cmd = [sys.executable, "-m", "torch.distributed.run", "--standalone", "--nproc-per-node=2",
               "-m", "romeo_lang.scale_train", "--model", str(data / "model"),
               "--tokens", str(data / "tokens.npy"), "--output", str(data / "checkpoint"),
               "--strategy", "fsdp", "--device", "cuda", "--precision", args.precision,
               "--random-init", "--batch-size", "2", "--accumulate", "2"]
        subprocess.run(cmd + ["--steps", "2", "--save-every", "2"], check=True, env=env)
        subprocess.run(cmd + ["--steps", "4", "--save-every", "4", "--resume"], check=True, env=env)
    print(json.dumps({"status": "passed", "test": "two-GPU FSDP train and resume",
                      "precision": args.precision, "devices": [torch.cuda.get_device_name(i) for i in range(2)]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
