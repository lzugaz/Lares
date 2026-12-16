"""A cross-encoder reranker behind a text-embeddings-inference style endpoint.

POST /rerank {"query": str, "texts": [str]} -> [{"index": int, "score": float}]
GET  /health -> {"model": str, "device": str}

Usage: python serve/rerank_server.py [--model BAAI/bge-reranker-v2-m3] [--port 8124]
                                     [--device cpu|mps] [--batch-size 8] [--max-length 384]
Needs: pip install sentence-transformers.

Memory: the default is the CPU (about 2.5 GB of weights, no GPU buffers). On Apple silicon MPS shares
unified memory with Ollama; if you pick it, PYTORCH_MPS_HIGH_WATERMARK_RATIO is capped at 0.5 here
unless you set it yourself, so torch cannot claim all of RAM.
"""

import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Must be set before torch is imported. Low must not exceed high.
os.environ.setdefault("PYTORCH_MPS_HIGH_WATERMARK_RATIO", "0.5")
os.environ.setdefault("PYTORCH_MPS_LOW_WATERMARK_RATIO", "0.4")
os.environ.setdefault("OMP_NUM_THREADS", str(max(1, min(4, (os.cpu_count() or 4) // 2))))

from sentence_transformers import CrossEncoder  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="BAAI/bge-reranker-v2-m3")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8124)
    parser.add_argument("--max-length", type=int, default=384)
    parser.add_argument("--device", choices=["cpu", "mps"], default="cpu")
    parser.add_argument("--batch-size", type=int, default=8)
    args = parser.parse_args()
    model = CrossEncoder(args.model, max_length=args.max_length, device=args.device)
    device = str(model.model.device)

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self.reply(200, {"model": args.model, "device": device})
            else:
                self.reply(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/rerank":
                self.reply(404, {"error": "not found"})
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            texts = body.get("texts") or body.get("documents") or []
            if not texts:
                self.reply(200, [])
                return
            scores = model.predict([(body["query"], text) for text in texts], batch_size=args.batch_size)
            self.reply(200, [{"index": i, "score": float(s)} for i, s in enumerate(scores)])

        def log_message(self, *_args) -> None:
            pass

    print(f"reranker {args.model} on {device} at http://{args.host}:{args.port}", flush=True)
    HTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
