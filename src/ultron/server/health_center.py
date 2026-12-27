"""Unified Health & Control Center endpoint (Plan 14 §3.2).

Aggregates daemon, brain mode, Ollama reachability, DayPilot SQLite integrity &
backup status, Local RAG stats, Screen Memory state, and Routines count into a
single cached (<300ms) response at ``GET /v1/ultron/health/full``.
"""

from __future__ import annotations

import os
import sqlite3
import time
from typing import Any

from fastapi import APIRouter, Request

from ultron.server.ultron_guard import check_ultron_request

health_router = APIRouter(prefix="/v1/ultron/health", tags=["health"])

_CACHE_TTL_SEC = 5.0
_CACHE: tuple[float, dict[str, Any]] | None = None


def collect_full_health(*, bypass_cache: bool = False) -> dict[str, Any]:
    """Collect a bounded-latency health snapshot of all OpenUltron subsystems."""
    global _CACHE
    now = time.monotonic()
    if not bypass_cache and _CACHE is not None and (now - _CACHE[0]) < _CACHE_TTL_SEC:
        return _CACHE[1]

    # 1. Brain routing mode
    brain_info: dict[str, Any] = {"mode": "unknown"}
    try:
        from ultron.server import ultron_brain

        if hasattr(ultron_brain, "brain_mode"):
            brain_info = dict(ultron_brain.brain_mode())
    except Exception as exc:
        brain_info = {"mode": "error", "error": str(exc)}

    # 2. DayPilot SQLite integrity & backup status
    dp_info: dict[str, Any] = {"ok": False}
    try:
        from ultron.daypilot.repo import get_daypilot_repo

        repo = get_daypilot_repo()
        db_path = getattr(repo, "db_path", None)
        integrity = "ok"
        if db_path and db_path.is_file():
            with sqlite3.connect(str(db_path), timeout=2.0) as conn:
                integrity = str(conn.execute("PRAGMA integrity_check").fetchone()[0])
        logs = repo.list_backup_logs()
        dp_info = {
            "ok": integrity == "ok",
            "integrity": integrity,
            "tasks": len(repo.list_tasks()),
            "blocks": len(repo.list_blocks()),
            "last_backup_utc": logs[0].created_at if logs else None,
        }
    except Exception as exc:
        dp_info = {"ok": False, "error": str(exc)}

    # 3. Local RAG stats
    rag_info: dict[str, Any] = {"folders": 0, "files": 0, "chunks": 0}
    try:
        from ultron.memory.local_rag import get_local_rag

        rag_info = get_local_rag().stats()
    except Exception as exc:
        rag_info = {"error": str(exc)}

    # 4. Screen memory & Routines
    sm_info: dict[str, Any] = {"enabled": False}
    try:
        from ultron.server.screen_memory import get_screen_memory

        sm = get_screen_memory()
        sm_info = {"enabled": sm.is_enabled(), "ttl_hours": sm.get_ttl_hours()}
    except Exception:
        pass

    routines_count = 0
    try:
        from ultron.server.routines_engine import load_routines

        routines_count = len(load_routines())
    except Exception:
        pass

    payload: dict[str, Any] = {
        "ok": dp_info.get("ok", False),
        "daemon": {"pid": os.getpid()},
        "brain": brain_info,
        "daypilot": dp_info,
        "rag": rag_info,
        "screen_memory": sm_info,
        "routines": {"count": routines_count},
    }
    _CACHE = (now, payload)
    return payload


@health_router.get("/full")
def full_health_route(request: Request, fresh: bool = False) -> dict[str, Any]:
    check_ultron_request(request)
    return collect_full_health(bypass_cache=fresh)
