# One image for the API and the AI worker (both need face_ai + InsightFace).

# Build stage: the full python image has gcc, needed to compile insightface.
FROM python:3.11 AS build
ENV PIP_NO_CACHE_DIR=1
WORKDIR /src
COPY services/ai /src/ai
COPY services/api/pyproject.toml /src/api/pyproject.toml
COPY services/api/app /src/api/app
RUN pip wheel --wheel-dir /wheels "/src/ai[insightface]" /src/api

# Runtime stage: slim, no compiler.
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
COPY --from=build /wheels /wheels
# insightface >= 1.0 depends on opencv-python, the GUI build of OpenCV: it needs libxcb/libGL,
# which this slim image does not have, so `import cv2` fails and the worker cannot start.
# Swap it for the headless build of the same version (same `cv2` module, no GUI libraries),
# then import the AI stack so a broken image fails here instead of at runtime.
RUN pip install --no-index --find-links=/wheels /wheels/*.whl \
 && pip uninstall -y opencv-python opencv-python-headless \
 && pip install --no-index --find-links=/wheels opencv-python-headless \
 && rm -rf /wheels \
 && python -c "import cv2, onnxruntime; from insightface.app import FaceAnalysis"
WORKDIR /srv/api
COPY services/api/alembic.ini ./alembic.ini
COPY services/api/alembic ./alembic
# Create the mount points owned by `app`: a new named volume copies this ownership, otherwise
# it is root-owned and the worker cannot download the face model into it.
RUN useradd --create-home app \
 && mkdir -p /srv/api/data /home/app/.insightface \
 && chown -R app /srv/api/data /home/app/.insightface
USER app
# InsightFace downloads buffalo_l to ~/.insightface on first use; mount a volume there.
EXPOSE 8000
# The API is only reachable through Caddy on the internal Docker network (no published port),
# so trust X-Forwarded-For from any peer there. Without this, every request looks like it
# comes from Caddy and per-IP rate limits apply to the whole school at once.
# Narrow it (e.g. to Caddy's subnet) if the API port is ever published.
ENV FORWARDED_ALLOW_IPS="*"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
