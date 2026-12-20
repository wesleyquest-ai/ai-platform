FROM python:3.12-slim@sha256:57cd7c3a7a273101a6485ba99423ee568157882804b1124b4dd04266317710de AS python
FROM codercom/code-server@sha256:bd4a3a022ff016954bf9ae6ea0bce6c7eef96a69da4d2fe34552638f32d4820c
COPY --from=python /usr/local/ /usr/local/
USER root
RUN ldconfig && python3 -c 'import ssl, sqlite3, ctypes, venv' && git --version && code-server --version
RUN groupmod -n workspace coder && usermod -l workspace -d /home/workspace -m coder
ENV USER=workspace HOME=/home/workspace
WORKDIR /home/workspace
USER 1000:1000
