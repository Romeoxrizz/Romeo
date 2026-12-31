"""Create a tiny local model config and token array for a training smoke test."""
import argparse
import json
from pathlib import Path
import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("directory")
args = parser.parse_args()
root = Path(args.directory)
root.mkdir(parents=True, exist_ok=True)
model = root / "model"
model.mkdir(exist_ok=True)
(model / "config.json").write_text(json.dumps({
    "model_type": "gpt2", "vocab_size": 64, "n_positions": 32,
    "n_ctx": 32, "n_embd": 32, "n_layer": 2, "n_head": 4,
    "bos_token_id": 0, "eos_token_id": 1
}), encoding="utf-8")
rng = np.random.default_rng(42)
np.save(root / "tokens.npy", rng.integers(0, 64, size=(32, 17), dtype=np.int64))
