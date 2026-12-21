"""Serve the LYA-GTM-v1 qualification checkpoint on 127.0.0.1:8766 (LYA_HOST and LYA_PORT change that, for a container: 0.0.0.0). With LYA_TOKEN set, /qualify needs the header Authorization: Bearer <token>.

Use the Python environment from the model project and pass the local checkpoint
directory as the only argument. The service runs offline.
"""
import hmac
import json
import math
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ.setdefault("HF_HOME", r"D:\laya-local\hf-cache")
os.environ.setdefault("USE_TF", "0")

QUESTION = {
    "qualified_lead": {
        "type": "noul",
        "instructions": "Is this company a qualified lead for the seller's ideal customer profile, with real need shown in the evidence?",
    },
}


def probability(model, state):
    try:
        answer = model.predict(state, QUESTION)["answers"]["qualified_lead"]
        score = float(answer["noul"])
        return score if math.isfinite(score) and 0 <= score <= 1 else None
    except (KeyError, TypeError, ValueError, RuntimeError):
        return None


def serve(model):
    token = os.environ.get("LYA_TOKEN", "").strip()

    class Handler(BaseHTTPRequestHandler):
        timeout = 10  # a slow or stuck caller must not hold the single worker

        def allowed(self):
            if not token:
                return True
            sent = self.headers.get("Authorization", "")
            return hmac.compare_digest(sent.encode(), ("Bearer " + token).encode())

        def reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            try:
                self.wfile.write(data)
            except OSError:
                pass

        def do_GET(self):
            if self.path == "/health":
                self.reply(200, {"model": "LYA-GTM-v1"})
            else:
                self.reply(404, {})

        def do_POST(self):
            if self.path != "/qualify":
                self.reply(404, {})
                return
            if not self.allowed():
                self.reply(401, {})
                return
            if self.headers.get_content_type() != "application/json":
                self.reply(415, {})
                return
            self.connection.settimeout(5)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 512_000:
                    raise ValueError("invalid body size")
                body = json.loads(self.rfile.read(size))
            except (ValueError, OSError):
                self.reply(400, {})
                return
            states = body.get("states") if isinstance(body, dict) else None
            if not isinstance(states, list) or not 1 <= len(states) <= 25 or any(
                not isinstance(state, str) or not 0 < len(state) <= 4000 for state in states
            ):
                self.reply(400, {})
                return
            self.reply(200, {"model": "LYA-GTM-v1", "scores": [probability(model, state) for state in states]})

        def log_message(self, *_args):
            pass

    with HTTPServer((os.environ.get("LYA_HOST", "127.0.0.1"), int(os.environ.get("LYA_PORT", "8766"))), Handler) as server:
        server.serve_forever()


if __name__ == "__main__":
    if len(sys.argv) != 2 or not (Path(sys.argv[1]) / "model.safetensors").is_file():
        raise SystemExit("Pass the local LYA-GTM-v1 checkpoint directory.")
    import laya

    serve(laya.load(sys.argv[1]))
