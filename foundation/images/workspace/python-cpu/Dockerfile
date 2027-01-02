FROM python:3.12-slim@sha256:57cd7c3a7a273101a6485ba99423ee568157882804b1124b4dd04266317710de AS python
RUN echo "uv==0.14.0 --hash=sha256:db600d1278ae358b79cad74f956e1e147a9d234303dbf67c2749bb9f0446bb66" | python -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r /dev/stdin
FROM codercom/code-server@sha256:bd4a3a022ff016954bf9ae6ea0bce6c7eef96a69da4d2fe34552638f32d4820c
COPY --from=python /usr/local/ /usr/local/
USER root
RUN ldconfig && python3 -c 'import ssl, sqlite3, ctypes, venv' && uv --version && curl --version && git --version && code-server --version
RUN groupmod -n workspace coder && usermod -l workspace -d /home/workspace -m coder
ENV USER=workspace HOME=/home/workspace
WORKDIR /home/workspace
COPY starter/ /opt/starters/fastapi/
COPY start-fastapi /usr/local/bin/start-fastapi
USER 1000:1000
