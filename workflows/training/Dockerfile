FROM prefecthq/prefect:3.8.5-python3.12
WORKDIR /opt/prefect/flow
COPY pyproject.toml ./
COPY src ./src
RUN pip install --no-cache-dir .
ENV PYTHONPATH=/opt/prefect/flow/src

