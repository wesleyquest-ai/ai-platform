"""GitLab HTTPS writer. Read immutable blobs and push one fast-forward commit without checkout."""

import asyncio
import base64
import os
import subprocess

from fastapi import HTTPException
from pydantic import SecretStr

from .trace import request


class GitLab:
    def __init__(self, url: str, token: SecretStr, directory: str):
        self.url = url
        self.directory = directory
        credentials = base64.b64encode(("oauth2:" + token.get_secret_value()).encode()).decode()
        self.env = {
            "PATH": os.defpath,
            "HOME": directory,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_ALLOW_PROTOCOL": "https",
            "GIT_CONFIG_COUNT": "2",
            "GIT_CONFIG_KEY_0": "http.extraHeader",
            "GIT_CONFIG_VALUE_0": "Authorization: Basic " + credentials,
            "GIT_CONFIG_KEY_1": "http.followRedirects",
            "GIT_CONFIG_VALUE_1": "false",
            "GIT_AUTHOR_NAME": "Portal",
            "GIT_AUTHOR_EMAIL": "portal@localhost",
            "GIT_COMMITTER_NAME": "Portal",
            "GIT_COMMITTER_EMAIL": "portal@localhost",
        }
        if ca := os.getenv("SSL_CERT_FILE"):
            self.env["GIT_SSL_CAINFO"] = ca

    def git(self, *args, data=b""):
        result = subprocess.run(
            ["git", *args],
            cwd=self.directory,
            env=self.env,
            input=data,
            capture_output=True,
            timeout=20,
        )
        if result.returncode:
            if args[0] == "push" and b"[rejected]" in result.stdout:
                raise HTTPException(409, "GitLab main changed. Refresh before retrying.")
            # Git stderr can include credentials. Never forward it to the UI or logs.
            raise ValueError("GitLab command failed")
        return result.stdout.decode()

    async def read(self, paths):
        with request("GIT", "/gitlab/read") as call:
            try:
                result = await asyncio.to_thread(self._read, paths)
            except (OSError, subprocess.SubprocessError) as exc:
                raise ValueError("GitLab unavailable") from exc
            call["status"] = 200
            return result

    def _read(self, paths):
        self.git("init", "--bare", "--quiet")
        self.git("fetch", "--no-tags", "--depth=1", self.url + ".git", "refs/heads/main")
        self.head = head = self.git("rev-parse", "FETCH_HEAD").strip()
        files = dict.fromkeys(paths)
        for line in self.git("ls-tree", "-l", head, "--", *paths).splitlines():
            meta, path = line.split("\t", 1)
            mode, kind, oid, size = meta.split()
            if mode != "100644" or kind != "blob" or int(size) > 1_000_000 or path not in files:
                raise HTTPException(409, "Unexpected GitLab file type or size.")
            files[path] = self.git("cat-file", "blob", oid)
        return head, files

    async def tree_files(self, revision):
        return await asyncio.to_thread(self._tree_files, revision)

    def _tree_files(self, revision):
        if revision != self.head:
            self.git("fetch", "--no-tags", "--depth=1", self.url + ".git", revision)
        entries = {}
        for line in self.git("ls-tree", "-rz", revision).split("\0"):
            if line:
                meta, path = line.split("\t", 1)
                mode, _, oid = meta.split()
                entries[path] = (mode, oid)
        return entries

    async def write(self, head, updates, headline, body):
        with request("GIT", "/gitlab/write") as call:
            try:
                result = await asyncio.to_thread(self._write, head, updates, headline, body)
            except (OSError, subprocess.SubprocessError) as exc:
                raise ValueError("GitLab unavailable") from exc
            call["status"] = 200
            return result

    def _write(self, head, updates, headline, body):
        self.git("read-tree", head)
        for path, value in updates.items():
            if value is None:
                self.git(
                    "update-index", "-z", "--index-info", data=f"0 {'0' * len(head)}\t{path}\0".encode()
                )
            else:
                oid = self.git("hash-object", "-w", "--stdin", data=value.encode()).strip()
                self.git("update-index", "--add", "--cacheinfo", "100644", oid, path)
        tree = self.git("write-tree").strip()
        commit = self.git("commit-tree", tree, "-p", head, "-m", headline, "-m", body).strip()
        self.git("push", "--porcelain", self.url + ".git", commit + ":refs/heads/main")
        return {"commit": commit, "url": self.url + "/-/commit/" + commit}
