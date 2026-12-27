"""Opt-in privacy-filtered Screen & App Work Memory (Plan 14 §2.3).

Disabled by default. When explicitly enabled, records rolling local-only window
activity into a dedicated ``screen_memory.db`` SQLite store with a hard-coded
sensitive-window denylist (password managers, incognito/private tabs, banking),
mandatory ``ultron_safety.redact()``, configurable TTL (24h–7d), and 1-click wipe.
"""

from __future__ import annotations

import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel

from ultron.core.paths import get_data_dir
from ultron.server import ultron_safety
from ultron.server.ultron_guard import check_ultron_request

DEFAULT_TTL_HOURS = 24
MAX_TTL_HOURS = 168  # 7 days

_DENY_PROCESS_RE = re.compile(
    r"\b(1password|bitwarden|keepass|keepassxc|lastpass|dashlane|enpass|"
    r"protonpass|authy|credential|keychain)\b",
    re.I,
)
_DENY_TITLE_RE = re.compile(
    r"\b(inprivate|incognito|private browsing|password|sign in|log in|login|"
    r"netbanking|internet banking|checkout|credit card|otp|2fa|authenticator|"
    r"1password|bitwarden|keepass|wallet|seed phrase)\b",
    re.I,
)

_DDL = """
CREATE TABLE IF NOT EXISTS screen_memory_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    app_name TEXT NOT NULL,
    window_title TEXT NOT NULL,
    snippet TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_screen_memory_ts ON screen_memory_entries(ts);
CREATE TABLE IF NOT EXISTS screen_memory_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def is_sensitive_window(app_name: str, window_title: str) -> bool:
    """Return True if this window must never be recorded."""
    if _DENY_PROCESS_RE.search(app_name or ""):
        return True
    if _DENY_TITLE_RE.search(window_title or ""):
        return True
    return False


class ScreenMemoryStore:
    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or (get_data_dir() / "screen_memory.db")
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(_DDL)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def is_enabled(self) -> bool:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT value FROM screen_memory_meta WHERE key = 'enabled'"
            ).fetchone()
            return bool(row and str(row["value"]) == "1")

    def set_enabled(self, enabled: bool) -> bool:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO screen_memory_meta(key, value) VALUES ('enabled', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                ("1" if enabled else "0",),
            )
            conn.commit()
        return enabled

    def get_ttl_hours(self) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT value FROM screen_memory_meta WHERE key = 'ttl_hours'"
            ).fetchone()
            if row:
                try:
                    return max(1, min(MAX_TTL_HOURS, int(row["value"])))
                except ValueError:
                    pass
        return DEFAULT_TTL_HOURS

    def set_ttl_hours(self, hours: int) -> int:
        clamped = max(1, min(MAX_TTL_HOURS, int(hours)))
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO screen_memory_meta(key, value) VALUES ('ttl_hours', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(clamped),),
            )
            conn.commit()
        return clamped

    def record(
        self,
        app_name: str,
        window_title: str,
        snippet: str = "",
        *,
        ts: float | None = None,
    ) -> bool:
        """Record a privacy-filtered entry if enabled and not on the denylist."""
        if not self.is_enabled():
            return False
        if is_sensitive_window(app_name, window_title):
            return False
        safe_title = ultron_safety.redact(window_title or "")[:240]
        safe_snippet = ultron_safety.redact(snippet or "")[:600]
        now = ts if ts is not None else time.time()
        cutoff = now - self.get_ttl_hours() * 3600
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM screen_memory_entries WHERE ts < ?", (cutoff,))
            conn.execute(
                "INSERT INTO screen_memory_entries("
                "ts, app_name, window_title, snippet) VALUES (?, ?, ?, ?)",
                (now, (app_name or "")[:120], safe_title, safe_snippet),
            )
            conn.commit()
        return True

    def recent(self, *, hours: int = 4, limit: int = 40) -> list[dict[str, Any]]:
        cutoff = time.time() - max(1, min(MAX_TTL_HOURS, int(hours))) * 3600
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, ts, app_name, window_title, snippet "
                "FROM screen_memory_entries WHERE ts >= ? "
                "ORDER BY ts DESC LIMIT ?",
                (cutoff, max(1, min(200, int(limit)))),
            ).fetchall()
        return [dict(r) for r in rows]

    def wipe(self) -> int:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM screen_memory_entries")
            conn.commit()
            return cur.rowcount


_DEFAULT_STORE: ScreenMemoryStore | None = None


def get_screen_memory() -> ScreenMemoryStore:
    global _DEFAULT_STORE
    if _DEFAULT_STORE is None:
        _DEFAULT_STORE = ScreenMemoryStore()
    return _DEFAULT_STORE


screen_memory_router = APIRouter(
    prefix="/v1/ultron/screen-memory", tags=["screen-memory"]
)


class _ScreenMemoryConfig(BaseModel):
    enabled: bool | None = None
    ttl_hours: int | None = None


@screen_memory_router.get("")
def get_screen_memory_route(
    request: Request,
    hours: int = Query(default=4, ge=1, le=168),
    limit: int = Query(default=40, ge=1, le=200),
) -> dict[str, Any]:
    check_ultron_request(request)
    store = get_screen_memory()
    return {
        "enabled": store.is_enabled(),
        "ttl_hours": store.get_ttl_hours(),
        "entries": store.recent(hours=hours, limit=limit) if store.is_enabled() else [],
    }


@screen_memory_router.post("/config")
def update_screen_memory_config(
    req: _ScreenMemoryConfig, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    store = get_screen_memory()
    if req.enabled is not None:
        store.set_enabled(req.enabled)
    if req.ttl_hours is not None:
        store.set_ttl_hours(req.ttl_hours)
    return {
        "enabled": store.is_enabled(),
        "ttl_hours": store.get_ttl_hours(),
    }


@screen_memory_router.delete("")
def wipe_screen_memory_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    deleted = get_screen_memory().wipe()
    return {"wiped": True, "deleted_count": deleted}
