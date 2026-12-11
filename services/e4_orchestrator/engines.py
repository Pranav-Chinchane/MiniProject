"""HTTP clients for E1-E3, with explicit timeouts. Tests swap the factory for in-process clients."""

from __future__ import annotations

from collections.abc import Callable

import httpx

from ..common.config import get_settings
from ..common.service_auth import service_headers

TIMEOUTS = {"e1": 10.0, "e2": 35.0, "e3": 25.0}


class EngineError(Exception):
    """An engine was unreachable, timed out or returned an unexpected error."""


_clients: dict[str, httpx.Client] = {}


def _default_factory(name: str) -> httpx.Client:
    """One pooled, long-lived client per engine. Creating a client costs ~0.25 s (TLS context set-up),
    which used to be paid on every call and made each page that reads scenarios take ~1 s."""
    if name not in _clients:
        s = get_settings()
        url = {"e1": s.e1_url, "e2": s.e2_url, "e3": s.e3_url}[name]
        _clients[name] = httpx.Client(base_url=url, timeout=TIMEOUTS[name], headers=service_headers())
    return _clients[name]


client_factory: Callable[[str], httpx.Client] = _default_factory


def call(name: str, method: str, path: str, json: object | None = None) -> httpx.Response:
    """Returns the response for 2xx/4xx. Raises EngineError for connection problems, timeouts and 5xx."""
    try:
        c = client_factory(name)
        res = c.request(method, path, json=json, headers=service_headers())
    except httpx.TimeoutException as exc:
        raise EngineError(f"{name.upper()} timed out after {TIMEOUTS[name]:.0f} s") from exc
    except httpx.HTTPError as exc:
        raise EngineError(f"{name.upper()} is not reachable ({exc.__class__.__name__})") from exc
    if res.status_code >= 500:
        raise EngineError(f"{name.upper()} failed with HTTP {res.status_code}")
    return res
