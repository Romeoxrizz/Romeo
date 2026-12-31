"""Execute a JSON-described sequence of Python library calls."""
import base64
from collections.abc import Iterator
from contextlib import redirect_stdout
import datetime
import importlib
import io
import json
from pathlib import Path
import sys


def serializable(value):
    if isinstance(value, (Path, datetime.date, datetime.time)):
        return str(value)
    if isinstance(value, bytes):
        return {"type": "bytes", "base64": base64.b64encode(value).decode("ascii")}
    if hasattr(value, "tolist"):
        return value.tolist()
    if hasattr(value, "to_dict"):
        return value.to_dict()
    if isinstance(value, Iterator):
        return list(value)
    raise TypeError("Cannot serialize " + type(value).__name__)


def execute(request):
    if "steps" not in request:
        request = {"steps": [request]}
    objects = {}

    def resolve(value):
        if isinstance(value, dict):
            if set(value) == {"$ref"}:
                return objects[value["$ref"]]
            return {k: resolve(v) for k, v in value.items()}
        if isinstance(value, list):
            return [resolve(v) for v in value]
        return value

    result = None
    for step in request["steps"]:
        if "target" in step:
            target = objects[step["target"]]
        else:
            target = importlib.import_module(step["module"])
        if "get" in step:
            result = target
            for part in step["get"].split("."):
                result = getattr(result, part)
        else:
            function = target
            for part in step["call"].split("."):
                function = getattr(function, part)
            result = function(*resolve(step.get("args", [])), **resolve(step.get("kwargs", {})))
        if "id" in step:
            objects[step["id"]] = result
    return objects[request["return"]] if "return" in request else result


def main():
    try:
        sys.path.insert(0, str(Path.cwd()))
        request = json.load(sys.stdin)
        captured = io.StringIO()
        with redirect_stdout(captured):
            result = execute(request)
        response = json.dumps({"ok": True, "value": result, "stdout": captured.getvalue()},
                              default=serializable, allow_nan=False)
    except Exception as error:
        response = json.dumps({"ok": False, "error": type(error).__name__ + ": " + str(error)})
    sys.stdout.write(response + "\n")


if __name__ == "__main__":
    main()
