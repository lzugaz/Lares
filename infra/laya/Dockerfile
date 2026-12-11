# The local decision engine (docs/decision-engine.md): a pinned `laya-serve` on CPU. Only the
# server is installed here; the 0.8B reader and the decision weights download from Hugging Face
# on the first request, into the cache volume.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ARG LAYA_VERSION=0.6.0
RUN pip install --no-cache-dir torch==2.14.0 --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir "laya[serve]==${LAYA_VERSION}" \
 && useradd --uid 10001 --create-home laya

USER laya
ENV HF_HOME=/home/laya/.cache/huggingface \
    USE_TF=0 \
    LAYA_HOST=0.0.0.0 \
    LAYA_PORT=8000 \
    LAYA_VEGA_DEFAULT=1 \
    LAYA_PRELOAD=0 \
    LAYA_IDLE_UNLOAD_SECONDS=300
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/health', timeout=2)"
CMD ["laya-serve"]
