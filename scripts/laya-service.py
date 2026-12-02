r"""
Local Laya service for StoolGTM (CR-009). Run with the Python of the Laya install, e.g.
  D:\laya-local\.venv\Scripts\python.exe scripts\laya-service.py
Listens on 127.0.0.1:8765 only. POST /estimate {"text": "..."} -> {"probability": 0..1}. The text is already stripped of emails and phone numbers by the app.
Laya ships over-confident (model card): the number is a labelled estimate, never a decision.
"""
import json
import os
import warnings
from http.server import BaseHTTPRequestHandler, HTTPServer

os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("HF_HOME", r"D:\laya-local\hf-cache")
warnings.filterwarnings("ignore")
from laya import Router  # noqa: E402

router = Router()
QUESTION = {
    "reachable": {
        "type": "noul",
        "instructions": "Does this company homepage text show that the company can be contacted or reached by a client (a contact page, contact form, sales or demo request, or a way to get in touch)?",
    }
}


def estimate(text: str):
    out = router.predict({"homepage": text[:2000]}, QUESTION)
    ans = out["answers"]["reachable"]
    p = ans.get("noul")
    if isinstance(p, dict):
        p = p.get("yes", p.get("probability"))
    return float(p)


class H(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {})

    def do_POST(self):
        if self.path != "/estimate":
            return self._send(404, {})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            text = str(json.loads(self.rfile.read(min(n, 20000)) or b"{}").get("text", ""))
            self._send(200, {"probability": max(0.0, min(1.0, estimate(text)))})
        except Exception as e:  # no estimate, never a crash
            self._send(500, {"error": type(e).__name__})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 8765), H).serve_forever()
