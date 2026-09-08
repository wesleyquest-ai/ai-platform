ARG PREFECT_IMAGE=prefecthq/prefect:3.8.5-python3.12
FROM ${PREFECT_IMAGE}

ARG PREFECT_DOCKER_VERSION=0.7.2
RUN pip install --no-cache-dir "prefect-docker==${PREFECT_DOCKER_VERSION}"

RUN mkdir -p /workspace/workflows
