"""Collect request metadata in the current task and its to_thread calls only."""

from contextlib import contextmanager
from contextvars import ContextVar
from time import monotonic
from urllib.parse import urlsplit

_active = ContextVar("operation_calls", default=None)


@contextmanager
def capture():
    calls = []
    token = _active.set(calls)
    try:
        yield calls
    finally:
        _active.reset(token)


@contextmanager
def request(method, url):
    start = monotonic()
    call = {"method": method, "path": urlsplit(url).path, "status": None}
    try:
        yield call
    except Exception as exc:
        call["status"] = getattr(exc, "status", None)
        raise
    finally:
        calls = _active.get()
        if calls is not None:
            call["ms"] = round((monotonic() - start) * 1000)
            calls.append(call)


def instrument(api):
    if _active.get() is None:
        return
    original = api.request

    def observed(method, url, *args, **kwargs):
        with request(method, url) as call:
            result = original(method, url, *args, **kwargs)
            call["status"] = result.status
            return result

    api.request = observed
