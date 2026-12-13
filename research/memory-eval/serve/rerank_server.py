"""A cross-encoder reranker behind a text-embeddings-inference style endpoint.

POST /rerank {"query": str, "texts": [str]} -> [{"index": int, "score": float}]
GET  /health -> {"model": str, "device": str}

Usage: python serve/rerank_server.py [--model BAAI/bge-reranker-v2-m3] [--port 8124]
Needs: pip install sentence-transformers (torch picks MPS on Apple silicon, else CPU).
"""

import argparse
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

from sentence_transformers import CrossEncoder


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="BAAI/bge-reranker-v2-m3")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8124)
    parser.add_argument("--max-length", type=int, default=512)
    args = parser.parse_args()
    model = CrossEncoder(args.model, max_length=args.max_length)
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
            scores = model.predict([(body["query"], text) for text in texts], batch_size=32)
            self.reply(200, [{"index": i, "score": float(s)} for i, s in enumerate(scores)])

        def log_message(self, *_args) -> None:
            pass

    print(f"reranker {args.model} on {device} at http://{args.host}:{args.port}", flush=True)
    HTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
