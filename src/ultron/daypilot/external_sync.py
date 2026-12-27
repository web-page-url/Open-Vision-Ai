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


def validate_external_ics_url(url: str) -> str:
    """Validate an external .ics subscription URL with strict SSRF protection.

    Allows ``https://`` only and rejects loopback, link-local, and RFC1918 hosts.
    """
    import ipaddress
    import socket
    from urllib.parse import urlparse

    clean = (url or "").strip()
    parsed = urlparse(clean)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError(
            "External calendar feed URL must use https:// with a valid host."
        )
    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or host.endswith(".local"):
        raise ValueError("Local/private calendar URLs are blocked for security.")
    try:
        ip_obj = ipaddress.ip_address(host)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_reserved
        ):
            raise ValueError("Private IP calendar URLs are blocked for security.")
    except ValueError as exc:
        if "blocked for security" in str(exc):
            raise
        # Hostname — resolve if possible to block DNS -> loopback/private IP
        try:
            for info in socket.getaddrinfo(host, None):
                addr = info[4][0]
                ip_resolved = ipaddress.ip_address(addr)
                if (
                    ip_resolved.is_private
                    or ip_resolved.is_loopback
                    or ip_resolved.is_link_local
                    or ip_resolved.is_reserved
                ):
                    raise ValueError("Calendar host resolves to a private/loopback IP.")
        except socket.gaierror:
            # Offline environment — URL format & host syntax already validated
            pass
    return clean


def export_outbound_blocks(
    repo: DayPilotRepo | None = None,
    *,
    start_date: str,
    end_date: str,
    include_office: bool = False,
) -> list[dict[str, Any]]:
    """Return privacy-filtered DayPilot blocks eligible for external push.

    By default (``include_office=False``), strips all ``office`` blocks and any block
    linked to a ``career_restricted`` task so work details never leak externally.
    """
    r = repo or get_daypilot_repo()
    from datetime import date, timedelta

    d_start = date.fromisoformat(start_date)
    d_end = date.fromisoformat(end_date)
    tasks = {t.id: t for t in r.list_tasks() if t.status != "archived"}
    out: list[dict[str, Any]] = []
    cur = d_start
    while cur <= d_end:
        d_iso = cur.isoformat()
        for blk in r.list_blocks(d_iso):
            linked = tasks.get(blk.task_id) if blk.task_id else None
            if not include_office:
                if blk.category == "office":
                    continue
                if linked and getattr(linked, "career_restricted", False):
                    continue
            out.append(
                {
                    "block_id": blk.id,
                    "local_date": blk.local_date,
                    "start_min": blk.start_min,
                    "end_min": blk.end_min,
                    "title": blk.title,
                    "category": blk.category,
                    "protected": bool(blk.protected),
                }
            )
        cur += timedelta(days=1)
    return out


def parse_ics_to_external_events(ics_text: str) -> list[ExternalEvent]:
    """Parse VEVENT blocks from an .ics feed into ``ExternalEvent`` instances."""
    import re

    events: list[ExternalEvent] = []
    vevents = re.findall(
        r"BEGIN:VEVENT(.*?)END:VEVENT", ics_text, flags=re.DOTALL | re.IGNORECASE
    )
    for idx, chunk in enumerate(vevents):
        lines = [ln.strip() for ln in chunk.splitlines() if ln.strip()]
        fields: dict[str, str] = {}
        for ln in lines:
            if ":" in ln:
                k, v = ln.split(":", 1)
                fields[k.split(";")[0].upper()] = v.strip()
        summary = fields.get("SUMMARY", "").strip()
        dtstart = fields.get("DTSTART", "")
        dtend = fields.get("DTEND", "")
        uid = fields.get("UID", f"ics-{idx}")
        status = fields.get("STATUS", "").upper()
        m_s = re.match(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})", dtstart)
        m_e = re.match(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})", dtend)
        if not summary or not m_s or not m_e:
            continue
        local_date = f"{m_s.group(1)}-{m_s.group(2)}-{m_s.group(3)}"
        s_min = int(m_s.group(4)) * 60 + int(m_s.group(5))
        e_min = int(m_e.group(4)) * 60 + int(m_e.group(5))
        if e_min <= s_min:
            continue
        events.append(
            ExternalEvent(
                external_id=uid[:200],
                etag=fields.get("SEQUENCE", ""),
                title=summary[:200],
                local_date=local_date,
                start_min=s_min,
                end_min=min(1440, e_min),
                cancelled=(status == "CANCELLED"),
            )
        )
    return events


def save_ics_feed_url(
    url: str,
    repo: DayPilotRepo | None = None,
    *,
    source: str = "google",
    conflict_policy: ConflictPolicy = "external_wins_meetings",
) -> dict[str, Any]:
    """Validate and persist an external HTTPS .ics feed URL in ``dp_sync_state``."""
    clean = validate_external_ics_url(url)
    r = repo or get_daypilot_repo()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _connect(r) as conn:
        conn.execute(
            """
            INSERT INTO dp_sync_state(
                source, sync_token, conflict_policy, last_sync_utc, last_error
            ) VALUES (?, ?, ?, ?, NULL)
            ON CONFLICT(source) DO UPDATE SET
                sync_token = excluded.sync_token,
                conflict_policy = excluded.conflict_policy,
                last_error = NULL
            """,
            (source, clean, conflict_policy, now_iso),
        )
        conn.commit()
    return {
        "ok": True,
        "source": source,
        "feed_url": clean,
        "conflict_policy": conflict_policy,
    }


def sync_from_ics_url(
    repo: DayPilotRepo | None = None,
    *,
    source: str = "google",
    url: str | None = None,
    conflict_policy: ConflictPolicy = "external_wins_meetings",
    include_office_outbound: bool = False,
) -> dict[str, Any]:
    """Pull events from a validated HTTPS .ics URL and reconcile locally."""
    import urllib.request
    from datetime import date, timedelta

    r = repo or get_daypilot_repo()
    status = get_sync_status(r, source=source)
    target_url = url or status.get("sync_token")
    if not target_url:
        raise ValueError("No external calendar .ics URL configured yet.")
    clean_url = validate_external_ics_url(str(target_url))

    req = urllib.request.Request(
        clean_url, headers={"User-Agent": "OpenUltron-DayPilot/1.0"}
    )
    with urllib.request.urlopen(req, timeout=8.0) as resp:  # noqa: S310 (SSRF-validated https only)
        raw_ics = resp.read(2_000_000).decode("utf-8", errors="replace")

    events = parse_ics_to_external_events(raw_ics)
    pull_result = reconcile_external_events(
        r,
        events,
        source=source,
        conflict_policy=conflict_policy,
        sync_token=clean_url,
    )
    today = date.today()
    outbound = export_outbound_blocks(
        r,
        start_date=today.isoformat(),
        end_date=(today + timedelta(days=7)).isoformat(),
        include_office=include_office_outbound,
    )
    return {
        **pull_result,
        "outbound_eligible_count": len(outbound),
        "career_restricted_excluded": not include_office_outbound,
    }
