"""Local demonstration API for Romeo predictions."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
from romeo_lang import Session

MODEL = Path(__file__).resolve().parent.parent / "examples" / "inference.romeo"


def predict(model, features):
    return model.call("predict", features, [0.5, 0.2, 0.1, 0.3], 0.1)


def serve(model):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/predict":
                self.send_error(404)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if size < 1 or size > 4096:
                    raise ValueError("Expected a small JSON request")
                body = json.loads(self.rfile.read(size))
                result = {"prediction": predict(model, body["features"])}
                status = 200
            except (ValueError, KeyError, RuntimeError) as error:
                result, status = {"error": str(error)}, 400
            data = json.dumps(result).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with HTTPServer(("127.0.0.1", 8081), Handler) as server:
        print("Prediction API listening on http://127.0.0.1:8081/predict")
        server.serve_forever()


if __name__ == "__main__":
    with Session.from_file(MODEL) as model:
        serve(model)
