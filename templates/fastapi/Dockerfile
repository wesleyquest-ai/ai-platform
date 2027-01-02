ARG PYTHON_IMAGE=python:3.12-slim@sha256:57cd7c3a7a273101a6485ba99423ee568157882804b1124b4dd04266317710de
FROM ${PYTHON_IMAGE} AS python
FROM python AS build
WORKDIR /app
COPY pyproject.toml uv.lock uv-requirements.txt ./
COPY wheels/ /wheels/
ARG OFFLINE=0
RUN set -eu; \
    if [ "$OFFLINE" = 1 ]; then \
      export PIP_NO_INDEX=1 PIP_FIND_LINKS=/wheels; \
    else test "$OFFLINE" = 0; fi; \
    python -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r uv-requirements.txt; \
    if [ "$OFFLINE" = 1 ]; then \
      uv export --offline --locked --no-dev --no-emit-project -o /tmp/requirements.txt >/dev/null; \
      uv venv --offline --no-python-downloads; \
      uv pip sync --offline --no-index --find-links=/wheels --only-binary=:all: --require-hashes --compile-bytecode /tmp/requirements.txt; \
    else \
      uv sync --compile-bytecode --locked --no-dev --no-install-project --no-cache --no-python-downloads; \
    fi

FROM python
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:${PATH}"
COPY --from=build /app/.venv ./.venv
COPY app/ ./app/
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
