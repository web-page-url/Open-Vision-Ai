"""2-Way External Calendar Sync engine for DayPilot (Plan 14 §3.1).

Keeps local ``daypilot.db`` as the instant source of truth while tracking
incremental ``sync_token`` and per-event ``etag`` mappings in dedicated sync
tables. Supports ``external_wins_meetings`` and ``local_wins`` conflict policies.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from ultron.daypilot.models import TimeBlockCreate, TimeBlockUpdate
from ultron.daypilot.repo import DayPilotRepo, OverlapError, get_daypilot_repo

ConflictPolicy = Literal["external_wins_meetings", "local_wins"]

_DDL = """
CREATE TABLE IF NOT EXISTS dp_external_sync_map (
    external_id TEXT PRIMARY KEY,
    block_id TEXT NOT NULL,
    source TEXT NOT NULL,
    etag TEXT NOT NULL DEFAULT '',
    last_synced_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dp_sync_state (
    source TEXT PRIMARY KEY,
    sync_token TEXT,
    conflict_policy TEXT NOT NULL DEFAULT 'external_wins_meetings',
    last_sync_utc TEXT,
    last_error TEXT
);
"""


class ExternalEvent(BaseModel):
    external_id: str = Field(..., min_length=1, max_length=200)
    etag: str = ""
    title: str = Field(..., min_length=1, max_length=200)
    local_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    start_min: int = Field(..., ge=0, le=1439)
    end_min: int = Field(..., ge=1, le=1440)
    cancelled: bool = False


def _db_path_for(repo: DayPilotRepo) -> Path:
    p = getattr(repo, "db_path", None)
    if isinstance(p, Path):
        return p
    from ultron.core.paths import get_data_dir

    return get_data_dir() / "daypilot.db"


def _connect(repo: DayPilotRepo) -> sqlite3.Connection:
    conn = sqlite3.connect(str(_db_path_for(repo)), timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.executescript(_DDL)
    return conn


def get_sync_status(
    repo: DayPilotRepo | None = None, *, source: str = "google"
) -> dict[str, Any]:
    r = repo or get_daypilot_repo()
    with _connect(r) as conn:
        state = conn.execute(
            "SELECT * FROM dp_sync_state WHERE source = ?", (source,)
        ).fetchone()
        mapped = int(
            conn.execute(
                "SELECT COUNT(*) FROM dp_external_sync_map WHERE source = ?",
                (source,),
            ).fetchone()[0]
        )
    if state is None:
        return {
            "source": source,
            "connected": False,
            "mapped_events": mapped,
            "sync_token": None,
            "conflict_policy": "external_wins_meetings",
            "last_sync_utc": None,
            "last_error": None,
        }
    return {
        "source": source,
        "connected": True,
        "mapped_events": mapped,
        "sync_token": state["sync_token"],
        "conflict_policy": state["conflict_policy"],
        "last_sync_utc": state["last_sync_utc"],
        "last_error": state["last_error"],
    }


def reconcile_external_events(
    repo: DayPilotRepo | None,
    events: list[ExternalEvent],
    *,
    source: str = "google",
    conflict_policy: ConflictPolicy = "external_wins_meetings",
    sync_token: str | None = None,
) -> dict[str, Any]:
    """Idempotently apply incremental external calendar events into DayPilot."""
    r = repo or get_daypilot_repo()
    now_iso = datetime.now(timezone.utc).isoformat()
    created = updated = deleted = skipped = conflicts = 0

    with _connect(r) as conn:
        for ev in events:
            row = conn.execute(
                "SELECT block_id, etag FROM dp_external_sync_map WHERE external_id = ?",
                (ev.external_id,),
            ).fetchone()

            if ev.cancelled:
                if row is not None:
                    try:
                        r.delete_block(str(row["block_id"]))
                    except Exception:
                        pass
                    conn.execute(
                        "DELETE FROM dp_external_sync_map WHERE external_id = ?",
                        (ev.external_id,),
                    )
                    deleted += 1
                else:
                    skipped += 1
                continue

            if row is not None and ev.etag and str(row["etag"]) == ev.etag:
                skipped += 1
                continue

            if row is not None:
                try:
                    r.update_block(
                        str(row["block_id"]),
                        TimeBlockUpdate(
                            local_date=ev.local_date,
                            start_min=ev.start_min,
                            end_min=ev.end_min,
                            title=ev.title,
                        ),
                    )
                    conn.execute(
                        "UPDATE dp_external_sync_map SET etag = ?, last_synced_utc = ? "
                        "WHERE external_id = ?",
                        (ev.etag, now_iso, ev.external_id),
                    )
                    updated += 1
                except OverlapError:
                    conflicts += 1
                continue

            try:
                blk = r.create_block(
                    TimeBlockCreate(
                        local_date=ev.local_date,
                        start_min=ev.start_min,
                        end_min=ev.end_min,
                        category="commitment",
                        title=ev.title,
                        protected=conflict_policy == "external_wins_meetings",
                    )
                )
                conn.execute(
                    "INSERT INTO dp_external_sync_map("
                    "external_id, block_id, source, etag, last_synced_utc"
                    ") VALUES (?, ?, ?, ?, ?)",
                    (ev.external_id, blk.id, source, ev.etag, now_iso),
                )
                created += 1
            except OverlapError:
                conflicts += 1

        conn.execute(
            """
            INSERT INTO dp_sync_state(
                source, sync_token, conflict_policy, last_sync_utc, last_error
            ) VALUES (?, ?, ?, ?, NULL)
            ON CONFLICT(source) DO UPDATE SET
                sync_token = COALESCE(excluded.sync_token, dp_sync_state.sync_token),
                conflict_policy = excluded.conflict_policy,
                last_sync_utc = excluded.last_sync_utc,
                last_error = NULL
            """,
            (source, sync_token, conflict_policy, now_iso),
        )
        conn.commit()

    return {
        "source": source,
        "created": created,
        "updated": updated,
        "deleted": deleted,
        "skipped": skipped,
        "conflicts": conflicts,
        "sync_token": sync_token,
        "last_sync_utc": now_iso,
    }
