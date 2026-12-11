# Decision engine (Laya)

A small local model that answers bounded questions in one fast pass (about 33 ms on a GPU, 0.2 to 1.5 s on a CPU) with a calibrated probability, an `abstain` flag, a conformal `predictionSet` and a `route` (`auto` or `review`). It never generates text. It is optional and off until `LARES_DECISION_URL` points at a server that speaks the `/v1/systemone` decision protocol; the adapter is `packages/adapters/src/providers/decision/laya/` and the neutral interface is `FastDecisionProvider` in `@lares/adapter-kit`.

Callers act only on `route: "auto"` and fall back to what they did before on any error, abstain or `review`.

## What it needs

- `pip install "laya[serve]==0.6.0"`, Python 3.10 or newer, CPU is enough.
- The "vega" engine with the smallest reader, `Qwen/Qwen3.5-0.8B` (`LAYA_VEGA_DEFAULT=1`). Its card measures 76.5% accuracy on 50,676 held-out records with the 0.8B reader, 79.1% with 4B and 81.1% with 27B, so 5x to 30x the memory buys 3 to 5 points. Only this engine returns `abstain`, `prediction_set` and `route`; the older encoder checkpoints do not, and the adapter sends their answers to review.
- Disk: about 2 GB of weights, downloaded from Hugging Face on the first request (not at install or start). RAM: plan on 3 GB while it runs; `LAYA_IDLE_UNLOAD_SECONDS=300` frees it when idle.
- Limits from the model card: zero-shot accuracy is modest (55.8% across 16 decision workflows on the 0.8B engine), and probabilities ship over-confident. That is why nothing here gates an action on it.

## Turning it on

- **Docker Compose** (source checkout; the desktop app's Docker stack and the images file pull the published `laya` image instead of building it): set `COMPOSE_PROFILES=decision` and `LARES_DECISION_URL=http://laya:8000` in `.env`. The `laya` service is built from `infra/laya/Dockerfile`, publishes `127.0.0.1:8123` only, and keeps weights in the `laya-cache` volume.
- **Anywhere else**: run `laya-serve` yourself (`LAYA_HOST=127.0.0.1 LAYA_PORT=8123 LAYA_VEGA_DEFAULT=1`) and set `LARES_DECISION_URL`. Set `LARES_DECISION_API_KEY` if you start it with `LAYA_API_KEY`. A loopback address is mapped to the host from inside containers like the local model address.
- **This computer on a Mac**: with 16 GB of memory or more and no `LARES_DECISION_URL` in `.env`, the app runs Laya in its own VM of the container runtime (3 GB) after the stack is ready, from `ghcr.io/lzugaz/lares/laya:<app version>`, which each release publishes. The image is fetched the first time and the VM listens on a loopback port the app picks. If the image cannot be fetched or the Mac has less memory, the app skips it without a message. Something already answering `http://127.0.0.1:8123/health` is used instead of starting one.

Model settings shows "Decision engine: Laya, on this computer" while the health check answers.

## Where it is used

- **Owner attention** (`packages/adapters/src/attention/owner-attention.ts`): `ownerAttention(provider, state, context)` returns `none | in-app | text | call`, or `undefined` when the engine is missing, down, unsure or routes to review. Finished-run notifications use it: when the engine is sure a completion needs nothing more (`none` or `in-app`), the open app is alerted and the phone is not pushed. Questions, takeovers and failures always push. `text` and `call` are advice only; a channel that can text or call the owner calls `ownerAttention` and decides what to do with them.
- Not used for approval checks or for picking a bot in a group chat: Auto Review already runs a tuned, evaluated decision model whose wrong "pass" runs an action, and a group message that names nobody is answered by every member, who each stay silent when it is not theirs.
