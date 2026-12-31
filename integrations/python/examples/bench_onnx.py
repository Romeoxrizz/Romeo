"""Benchmark an ONNX model using named arrays in an NPZ file."""
import argparse
import json
import platform
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model")
    parser.add_argument("--inputs", help="NPZ file with arrays named after model inputs")
    parser.add_argument("--sample-iris", action="store_true", help="Use the ONNX Runtime bundled sample")
    parser.add_argument("--provider", default="CPUExecutionProvider")
    parser.add_argument("--warmup", type=int, default=20)
    parser.add_argument("--runs", type=int, default=200)
    args = parser.parse_args()
    if args.warmup < 0 or args.runs < 1 or (not args.sample_iris and not (args.model and args.inputs)):
        parser.error("Provide --model and --inputs, or --sample-iris, with positive runs")
    import numpy as np
    import onnxruntime as ort
    if args.sample_iris:
        path = Path(ort.__file__).parent / "datasets" / "logreg_iris.onnx"
        inputs = {"float_input": np.array([[5.1, 3.5], [4.9, 3.0], [4.7, 3.2]], dtype=np.float32)}
    else:
        path = Path(args.model)
        with np.load(args.inputs, allow_pickle=False) as data:
            inputs = {name: data[name] for name in data.files}
    if args.provider not in ort.get_available_providers():
        raise ValueError("Requested provider is unavailable: " + args.provider)
    session = ort.InferenceSession(str(path), providers=[args.provider])
    reference = session.run(None, inputs)
    for _ in range(args.warmup):
        session.run(None, inputs)
    times = []
    for _ in range(args.runs):
        start = time.perf_counter_ns()
        outputs = session.run(None, inputs)
        times.append((time.perf_counter_ns() - start) / 1e6)
    for a, b in zip(reference, outputs):
        if isinstance(a, np.ndarray) and not np.array_equal(a, b, equal_nan=True):
            raise RuntimeError("Repeated inference changed output")
    print(json.dumps({"model": str(path), "runtime": ort.__version__, "platform": platform.platform(),
                      "providers": session.get_providers(), "inputs": {k: list(v.shape) for k,v in inputs.items()},
                      "runs": args.runs, "warmup": args.warmup,
                      "p50_ms": float(np.percentile(times, 50)),
                      "p95_ms": float(np.percentile(times, 95)),
                      "mean_ms": float(np.mean(times))}, indent=2))


if __name__ == "__main__":
    main()
