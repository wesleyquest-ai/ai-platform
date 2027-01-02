# Supply trusted kubectl and helm binaries for the runner architecture in the build context.
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.12.0
ARG PYTHON_IMAGE=python:3.12-slim
FROM ${UV_IMAGE} AS uv
FROM ${PYTHON_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates openssl && apt-get clean
COPY --from=uv /uv /usr/local/bin/uv
COPY kubectl helm /usr/local/bin/
RUN python -m pip install --no-cache-dir PyYAML==6.0.3 && kubectl version --client && helm version --short && openssl version && uv --version
