FROM prefecthq/prefect:3.8.5-python3.12

COPY --from=ghcr.io/astral-sh/uv:0.12.0 /uv /uvx /bin/

WORKDIR /opt/prefect/flow
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

ENV PATH="/opt/prefect/flow/.venv/bin:${PATH}"
ENV PYTHONPATH=/opt/prefect/flow/src
