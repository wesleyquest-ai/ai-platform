ARG POSTGRES_IMAGE=postgres:17-alpine
FROM ${POSTGRES_IMAGE}

COPY --chmod=0755 init-platform.sh /docker-entrypoint-initdb.d/01-platform.sh
