"""Verify two-rank CPU training and exact checkpoint resume."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    import torch
    import torch.distributed.checkpoint as dcp
    from torch.distributed.checkpoint.state_dict import get_state_dict
    from transformers import AutoConfig, AutoModelForCausalLM
    root = Path(__file__).resolve().parents[1]
    env = os.environ.copy()
    env["PYTHONPATH"] = str(root / "integrations/python") + os.pathsep + env.get("PYTHONPATH", "")
    env["OMP_NUM_THREADS"] = "1"
    with tempfile.TemporaryDirectory(prefix="romeo-cpu-smoke-") as temp:
        data = Path(temp)
        subprocess.run([sys.executable, str(root / "integrations/python/examples/make_scale_smoke.py"), temp],
                       check=True, env=env)
        common = [sys.executable, "-m", "torch.distributed.run", "--standalone", "--nproc-per-node=2",
                  "-m", "romeo_lang.scale_train", "--model", str(data / "model"),
                  "--tokens", str(data / "tokens.npy"), "--device", "cpu", "--strategy", "ddp",
                  "--precision", "fp32", "--random-init", "--batch-size", "2", "--accumulate", "2"]
        for name, steps, resume in [("resume", 3, False), ("resume", 5, True), ("baseline", 5, False)]:
            subprocess.run(common + ["--output", str(data / name), "--steps", str(steps),
                                    "--save-every", str(steps)] + (["--resume"] if resume else []),
                           check=True, env=env, stdout=subprocess.DEVNULL)
        def load(path):
            config = AutoConfig.from_pretrained(data / "model", local_files_only=True)
            model = AutoModelForCausalLM.from_config(config)
            optimizer = torch.optim.AdamW(model.parameters(), lr=0.0001)
            ms, osd = get_state_dict(model, optimizer)
            state = {"model": ms, "optimizer": osd, "position": torch.zeros(3, dtype=torch.int64),
                     "rng_cpu": torch.zeros((2, torch.get_rng_state().numel()), dtype=torch.uint8)}
            dcp.load(state, checkpoint_id=path)
            return state
        a, b = load(data / "resume"), load(data / "baseline")
        difference = max((a["model"][k] - b["model"][k]).abs().max().item() for k in a["model"])
        rng_equal = torch.equal(a["rng_cpu"], b["rng_cpu"])
        position_equal = torch.equal(a["position"], b["position"])
        if difference > 1e-6 or not rng_equal or not position_equal:
            raise RuntimeError("Resume differs from uninterrupted training")
        print(json.dumps({"status": "passed", "ranks": 2, "device": "cpu", "strategy": "ddp",
                          "steps": 5, "resume_at": 3, "max_model_difference": difference,
                          "rng_equal": rng_equal, "position_equal": position_equal,
                          "torch": torch.__version__}, indent=2))


if __name__ == "__main__":
    main()
