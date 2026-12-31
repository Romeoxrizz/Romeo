"""Benchmark a local CTranslate2 Whisper checkpoint on LibriSpeech Parquet."""
import argparse
import io
import json
import platform
import re
import time
from pathlib import Path


def words(text):
    return re.findall(r"[a-z0-9]+(?:'[a-z0-9]+)?", text.lower())


def edit_distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        next_row = [i]
        for j, y in enumerate(b, 1):
            next_row.append(min(next_row[-1] + 1, row[j] + 1, row[j-1] + (x != y)))
        row = next_row
    return row[-1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True, help="Local CTranslate2 model directory")
    parser.add_argument("--parquet", required=True, help="LibriSpeech audio/text Parquet")
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--compute", default="int8")
    args = parser.parse_args()
    if args.samples < 1 or args.threads < 1 or not Path(args.model).is_dir():
        parser.error("A local model directory and positive samples/threads are required")
    import ctranslate2
    import pyarrow.parquet as pq
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    rows = []
    for batch in pq.ParquetFile(args.parquet).iter_batches(batch_size=args.samples, columns=["audio", "text", "id"]):
        rows.extend(batch.to_pylist())
        break
    if not rows:
        raise ValueError("Empty dataset")
    samples = [(r["id"], decode_audio(io.BytesIO(r["audio"]["bytes"]), sampling_rate=16000), r["text"]) for r in rows]
    start = time.perf_counter()
    model = WhisperModel(args.model, device=args.device, compute_type=args.compute,
                         cpu_threads=args.threads, num_workers=1, local_files_only=True)
    load_seconds = time.perf_counter() - start
    def transcribe(audio):
        segments, _ = model.transcribe(audio, language="en", beam_size=1, temperature=0,
                                       condition_on_previous_text=False, vad_filter=False)
        return " ".join(segment.text.strip() for segment in segments)
    transcribe(samples[0][1])  # Warmup, excluded from timing.
    details = []
    for sample_id, audio, reference in samples:
        start = time.perf_counter()
        prediction = transcribe(audio)
        elapsed = time.perf_counter() - start
        ref, hyp = words(reference), words(prediction)
        details.append({"id": sample_id, "audio_seconds": len(audio)/16000,
                        "inference_seconds": elapsed, "reference_words": len(ref),
                        "word_errors": edit_distance(ref, hyp)})
    seconds = sum(r["audio_seconds"] for r in details)
    elapsed = sum(r["inference_seconds"] for r in details)
    print(json.dumps({"model": str(Path(args.model).resolve()), "device": args.device,
                      "compute_type": args.compute, "threads": args.threads,
                      "ctranslate2": ctranslate2.__version__, "platform": platform.platform(),
                      "load_seconds": load_seconds, "samples": len(details),
                      "audio_seconds": seconds, "inference_seconds": elapsed,
                      "real_time_factor": elapsed / seconds,
                      "word_error_rate": sum(r["word_errors"] for r in details) /
                          sum(r["reference_words"] for r in details),
                      "normalization": "lowercase alphanumeric words with internal apostrophes",
                      "details": details}, indent=2))


if __name__ == "__main__":
    main()
