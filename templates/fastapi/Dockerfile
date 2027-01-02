FROM python:3.12-slim@sha256:57cd7c3a7a273101a6485ba99423ee568157882804b1124b4dd04266317710de AS python
FROM python AS build
RUN echo "uv==0.14.0 --hash=sha256:db600d1278ae358b79cad74f956e1e147a9d234303dbf67c2749bb9f0446bb66" | python -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r /dev/stdin
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --compile-bytecode --locked --no-dev --no-install-project --no-cache --no-python-downloads

FROM python
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:${PATH}"
COPY --from=build /app/.venv ./.venv
COPY app/ ./app/
USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
