"""Call Romeo functions from Python through a persistent Node/WebAssembly worker."""
import json
import os
from pathlib import Path
import subprocess


def _home(explicit=None):
    candidates = [explicit, os.environ.get("ROMEO_HOME")]
    candidates.extend(Path(__file__).resolve().parents)
    for candidate in candidates:
        if candidate and (Path(candidate) / "tools" / "python-worker.mjs").is_file():
            return Path(candidate).resolve()
    raise RuntimeError("Set ROMEO_HOME to the Romeo project directory")


def _convert(value):
    # NumPy arrays and scalars provide tolist()/item() without a NumPy dependency.
    if hasattr(value, "tolist"):
        return _convert(value.tolist())
    if isinstance(value, (list, tuple)):
        return [_convert(item) for item in value]
    return value


class Session:
    """A compiled Romeo module. Use as a context manager to close the worker."""

    def __init__(self, source, *, home=None, node="node", file=None):
        worker = _home(home) / "tools" / "python-worker.mjs"
        self._process = subprocess.Popen(
            [node, str(worker)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf-8"
        )
        self.last_output = []
        try:
            result = self._request({"op": "load", "source": source,
                                    "file": str(Path(file).resolve()) if file else None})
            self.functions = result["functions"]
        except Exception:
            self.close()
            raise

    @classmethod
    def from_file(cls, file, **kwargs):
        path = Path(file).resolve()
        return cls(path.read_text(encoding="utf-8"), file=path, **kwargs)

    def _request(self, message):
        if self._process.poll() is not None:
            raise RuntimeError("Romeo worker has stopped")
        self._process.stdin.write(json.dumps(message, allow_nan=False) + "\n")
        self._process.stdin.flush()
        line = self._process.stdout.readline()
        if not line:
            raise RuntimeError("Romeo worker closed its output")
        result = json.loads(line)
        if not result["ok"]:
            raise RuntimeError(result["error"])
        return result

    def call(self, name, *args):
        result = self._request({"op": "call", "name": name,
                                "args": [_convert(arg) for arg in args]})
        self.last_output = result["output"]
        return result["value"]

    def call_many(self, name, rows):
        """Call a function for each argument row in one worker round trip."""
        result = self._request({"op": "batch", "name": name,
                                "rows": [_convert(row) for row in rows]})
        self.last_output = result["output"]
        return result["values"]

    def close(self):
        if self._process.stdin:
            self._process.stdin.close()
        self._process.wait()
        if self._process.stdout:
            self._process.stdout.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
