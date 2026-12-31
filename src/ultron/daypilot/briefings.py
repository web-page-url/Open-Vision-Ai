"""Proactive persona-styled DayPilot briefings & sprint check-ins (Plan 14 §1.2).

Maintains an idempotent ``dp_briefing_log`` table in ``daypilot.db`` so morning,
sprint-end, and end-of-day briefings respect quiet hours, active focus sprints,
snooze windows, and a strict 65-word spoken budget.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from ultron.daypilot import DEFAULT_USER_ID
from ultron.daypilot.coach import rank_next_action
from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo
from ultron.daypilot.schedule import local_today_str
from ultron.daypilot.sleep import parse_hhmm

MAX_SPOKEN_WORDS = 65

_DDL = """
CREATE TABLE IF NOT EXISTS dp_briefing_log (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    ref_key TEXT NOT NULL,
    status TEXT NOT NULL,
    snooze_until_utc TEXT,
    created_at_utc TEXT NOT NULL,
    UNIQUE(user_id, kind, ref_key)
);
"""


def _db_path_for(repo: DayPilotRepo) -> Path:
    p = getattr(repo, "db_path", None)
    if isinstance(p, Path):
        return p
    from ultron.core.paths import get_data_dir

    return get_data_dir() / "daypilot.db"


def _connect(repo: DayPilotRepo) -> sqlite3.Connection:
    conn = sqlite3.connect(str(_db_path_for(repo)), timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute(_DDL)
    return conn


def _cap_words(text: str, limit: int = MAX_SPOKEN_WORDS) -> str:
    words = text.split()
    if len(words) <= limit:
        return text.strip()
    return " ".join(words[:limit]).rstrip(",;:") + "."


def _in_quiet_window(now_min: int, bedtime_min: int, wake_min: int) -> bool:
    if bedtime_min > wake_min:
        return now_min >= bedtime_min or now_min < wake_min
    return bedtime_min <= now_min < wake_min


def _already_handled(
    conn: sqlite3.Connection,
    user_id: str,
    kind: str,
    ref_key: str,
    now_utc: datetime,
) -> bool:
    row = conn.execute(
        "SELECT status, snooze_until_utc FROM dp_briefing_log "
        "WHERE user_id = ? AND kind = ? AND ref_key = ?",
        (user_id, kind, ref_key),
    ).fetchone()
    if row is None:
        return False
    status = str(row["status"])
    if status in ("spoken", "dismissed"):
        return True
    if status == "snoozed" and row["snooze_until_utc"]:
        try:
            until = datetime.fromisoformat(str(row["snooze_until_utc"]))
            if until.tzinfo is None:
                until = until.replace(tzinfo=timezone.utc)
            if now_utc < until:
                return True
        except ValueError:
            pass
    return False


def _persona_prefix(persona_id: str | None) -> tuple[str, str]:
    try:
        from ultron.personas import get_active_persona, get_persona

        p = get_persona(persona_id) if persona_id else get_active_persona()
        return p.id, p.call_me_default or "sir"
    except Exception:
        return "ultron", "sir"


def get_due_briefing(
    repo: DayPilotRepo | None = None,
    *,
    now_local: datetime | None = None,
    persona_id: str | None = None,
    user_id: str = DEFAULT_USER_ID,
) -> dict[str, Any] | None:
    """Return the next due briefing (morning, sprint_end, or eod) or None."""
    r = repo or get_daypilot_repo()
    settings = r.get_settings(user_id)
    tz = ZoneInfo(settings.timezone)
    now_dt = now_local or datetime.now(tz)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=tz)
    now_utc = now_dt.astimezone(timezone.utc)
    now_min = now_dt.hour * 60 + now_dt.minute
    today = (
        now_dt.date().isoformat() if now_local else local_today_str(settings.timezone)
    )

    pid, addr = _persona_prefix(persona_id)
    focus = r.get_active_focus(user_id)

    with _connect(r) as conn:
        # 1. Sprint completion check-in (fires even if focus just hit 0)
        if (
            focus is not None
            and focus.status == "running"
            and int(focus.remaining_sec) == 0
            and not _already_handled(conn, user_id, "sprint_end", focus.id, now_utc)
        ):
            spoken = _cap_words(
                f"Focus sprint complete, {addr}: {focus.label}. "
                "Did you finish it, or should I extend by 15 minutes?"
            )
            return {
                "id": f"brief_sprint_{focus.id}",
                "kind": "sprint_end",
                "ref_key": focus.id,
                "persona_id": pid,
                "spoken_text": spoken,
                "summary_md": f"**Sprint Complete:** {focus.label}",
            }

        # Suppress morning/EOD while actively focused or in quiet/sleep hours
        if (
            focus is not None
            and focus.status == "running"
            and int(focus.remaining_sec) > 0
        ):
            return None

        bedtime_min = parse_hhmm(settings.bedtime_hhmm)
        wake_min = parse_hhmm(settings.wake_hhmm)
        if _in_quiet_window(now_min, bedtime_min, wake_min):
            return None

        all_tasks = r.list_tasks(user_id=user_id)
        today_tasks = [
            t for t in all_tasks if t.scheduled_date == today and t.status != "archived"
        ]
        open_tasks = [t for t in today_tasks if t.status != "done"]
        done_count = sum(1 for t in today_tasks if t.status == "done")
        blocks = r.list_blocks(local_date=today, user_id=user_id)

        # 2. Morning briefing (first 4 hours after wake)
        if wake_min <= now_min < min(1440, wake_min + 240):
            if not _already_handled(conn, user_id, "morning", today, now_utc):
                nxt, _ = rank_next_action(
                    open_tasks, heavy_workday=settings.heavy_workday_mode
                )
                top_line = (
                    f"Top priority: {nxt.title}." if nxt else "No open frog task yet."
                )
                spoken = _cap_words(
                    f"Good morning, {addr}. You have {len(blocks)} scheduled blocks "
                    f"and {len(open_tasks)} open tasks today. {top_line}"
                )
                return {
                    "id": f"brief_morning_{today}",
                    "kind": "morning",
                    "ref_key": today,
                    "persona_id": pid,
                    "spoken_text": spoken,
                    "summary_md": (
                        f"**Morning Brief ({today}):** {len(blocks)} blocks, "
                        f"{len(open_tasks)} open tasks. {top_line}"
                    ),
                }

        # 3. End-of-day shutdown briefing (2 hours before bedtime)
        eod_start = (bedtime_min - 120) % 1440
        in_eod = (
            eod_start <= now_min < bedtime_min
            if eod_start < bedtime_min
            else (now_min >= eod_start or now_min < bedtime_min)
        )
        if in_eod and not _already_handled(conn, user_id, "eod", today, now_utc):
            spoken = _cap_words(
                f"Evening wrap-up, {addr}. You completed {done_count} tasks today with "
                f"{len(open_tasks)} remaining. Say roll over to move them to tomorrow."
            )
            return {
                "id": f"brief_eod_{today}",
                "kind": "eod",
                "ref_key": today,
                "persona_id": pid,
                "spoken_text": spoken,
                "summary_md": (
                    f"**EOD Wrap-Up ({today}):** {done_count} done, "
                    f"{len(open_tasks)} remaining."
                ),
            }

        # 4. Gentle sleep wind-down nudge (25 min before bedtime)
        wd_start = (bedtime_min - 25) % 1440
        in_wd = (
            wd_start <= now_min < bedtime_min
            if wd_start < bedtime_min
            else (now_min >= wd_start or now_min < bedtime_min)
        )
        if in_wd and not _already_handled(conn, user_id, "wind_down", today, now_utc):
            mins_left = (bedtime_min - now_min) % 1440
            spoken = _cap_words(
                f"Gentle wind-down check, {addr}: bedtime is in {mins_left} minutes. "
                "Wrap up screens to protect your sleep target."
            )
            return {
                "id": f"brief_wind_down_{today}",
                "kind": "wind_down",
                "ref_key": today,
                "persona_id": pid,
                "spoken_text": spoken,
                "summary_md": (
                    f"**Sleep Wind-Down ({today}):** Bedtime in {mins_left}m "
                    f"({settings.bedtime_hhmm})."
                ),
            }

        # 5. Afternoon hydration nudge (13:00-17:00 if < 4 glasses logged)
        if 780 <= now_min < 1020 and not _already_handled(
            conn, user_id, "hydration", today, now_utc
        ):
            checkin = r.get_checkin(today, user_id)
            if checkin.hydration_glasses < 4:
                spoken = _cap_words(
                    f"Quick hydration check, {addr}: you're at "
                    f"{checkin.hydration_glasses} of 8 glasses today. "
                    "Grab a glass of water to keep afternoon energy steady."
                )
                return {
                    "id": f"brief_hydration_{today}",
                    "kind": "hydration",
                    "ref_key": today,
                    "persona_id": pid,
                    "spoken_text": spoken,
                    "summary_md": (
                        f"**Hydration Nudge ({today}):** "
                        f"{checkin.hydration_glasses}/8 glasses logged."
                    ),
                }

    return None


def ack_briefing(
    repo: DayPilotRepo | None,
    briefing_id: str,
    *,
    status: str = "spoken",
    snooze_min: int = 15,
    kind: str | None = None,
    ref_key: str | None = None,
    user_id: str = DEFAULT_USER_ID,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Record a briefing as spoken, snoozed, or dismissed (idempotent)."""
    r = repo or get_daypilot_repo()
    if status not in ("spoken", "snoozed", "dismissed"):
        raise ValueError(f"Invalid briefing ack status: {status}")

    # Infer kind/ref_key from deterministic briefing_id if omitted
    if not kind or not ref_key:
        if briefing_id.startswith("brief_wind_down_"):
            kind = kind or "wind_down"
            ref_key = ref_key or briefing_id[len("brief_wind_down_") :]
        elif briefing_id.startswith("brief_sprint_"):
            kind = kind or "sprint_end"
            ref_key = ref_key or briefing_id[len("brief_sprint_") :]
        else:
            parts = briefing_id.split("_", 2)
            if len(parts) == 3 and parts[0] == "brief":
                kind = kind or parts[1]
                ref_key = ref_key or parts[2]
            else:
                kind = kind or "morning"
                ref_key = ref_key or briefing_id

    ref_now = now_utc or datetime.now(timezone.utc)
    snooze_until = (
        (ref_now + timedelta(minutes=max(1, min(240, int(snooze_min))))).isoformat()
        if status == "snoozed"
        else None
    )
    with _connect(r) as conn:
        conn.execute(
            """
            INSERT INTO dp_briefing_log (
                id, user_id, kind, ref_key, status, snooze_until_utc, created_at_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, kind, ref_key) DO UPDATE SET
                status = excluded.status,
                snooze_until_utc = excluded.snooze_until_utc
            """,
            (
                briefing_id,
                user_id,
                kind,
                ref_key,
                status,
                snooze_until,
                ref_now.isoformat(),
            ),
        )
        conn.commit()
    return {
        "acked": True,
        "id": briefing_id,
        "kind": kind,
        "ref_key": ref_key,
        "status": status,
        "snooze_until_utc": snooze_until,
    }


def _fmt_min_12h(minutes: int) -> str:
    """Format minutes-from-midnight into compact 12-hour speech time."""
    h = (minutes // 60) % 24
    m = minutes % 60
    suffix = "AM" if h < 12 else "PM"
    h12 = h % 12 or 12
    return f"{h12}:{m:02d} {suffix}" if m else f"{h12} {suffix}"


def build_unified_morning_brief(
    repo: DayPilotRepo | None = None,
    *,
    now_local: datetime | None = None,
    user_id: str = DEFAULT_USER_ID,
) -> dict[str, Any]:
    """Build a unified spoken & structured morning brief from real DayPilot state.

    Combines today's top ranked priority, scheduled focus blocks, synced calendar
    meetings (.ics / external), and open/completed task counts into a concise
    <= 85-word spoken briefing. Never throws on empty schedules.
    """
    r = repo or get_daypilot_repo()
    settings = r.get_settings(user_id)
    tz = ZoneInfo(settings.timezone)
    now_dt = now_local or datetime.now(tz)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=tz)
    today = (
        now_dt.date().isoformat() if now_local else local_today_str(settings.timezone)
    )
    h = now_dt.hour
    greeting = (
        "Good morning"
        if 4 <= h < 12
        else "Good afternoon" if 12 <= h < 17 else "Good evening"
    )
    date_label = now_dt.strftime("%A, %B %d").replace(" 0", " ")

    all_tasks = r.list_tasks(user_id=user_id)
    today_tasks = [
        t for t in all_tasks if t.scheduled_date == today and t.status != "archived"
    ]
    open_tasks = [t for t in today_tasks if t.status != "done"]
    done_tasks = [t for t in today_tasks if t.status == "done"]

    blocks = [
        b
        for b in r.list_blocks(local_date=today, user_id=user_id)
        if getattr(b, "status", "planned") not in ("cancelled", "skipped")
    ]
    meetings: list[dict[str, Any]] = []
    focus_blocks: list[dict[str, Any]] = []
    for b in blocks:
        is_ics = bool(getattr(b, "ics_uid", None))
        cat = str(getattr(b, "category", "life") or "life")
        entry = {
            "id": b.id,
            "title": b.title,
            "start_min": b.start_min,
            "end_min": b.end_min,
            "time_label": _fmt_min_12h(b.start_min),
            "pillar": cat,
            "source": "ics" if is_ics else "manual",
        }
        if is_ics or cat.lower() == "commitment":
            meetings.append(entry)
        else:
            focus_blocks.append(entry)

    ranked, _ = rank_next_action(
        open_tasks, heavy_workday=settings.heavy_workday_mode
    )
    top_action = ranked.title if ranked else (open_tasks[0].title if open_tasks else "")

    parts: list[str] = [f"{greeting}. It's {date_label}."]
    if top_action:
        parts.append(f"Your top priority is {top_action}.")
    if meetings:
        mt_list = ", ".join(
            f"{m['title']} at {m['time_label']}" for m in meetings[:2]
        )
        parts.append(
            f"On your calendar: {mt_list}."
            if len(meetings) <= 2
            else f"You have {len(meetings)} calendar events, starting with {mt_list}."
        )
    if focus_blocks:
        fb = focus_blocks[0]
        parts.append(
            f"First focus block: {fb['title']} at {fb['time_label']}."
        )
    if open_tasks or done_tasks:
        parts.append(
            f"Tasks: {len(open_tasks)} open"
            + (f" and {len(done_tasks)} done." if done_tasks else ".")
        )
    elif not meetings and not focus_blocks:
        parts.append(
            "Your DayPilot schedule is clear today. "
            "Say 'Prepare my best day' to plan it."
        )

    spoken = _cap_words(" ".join(parts), limit=85)
    return {
        "local_date": today,
        "greeting": greeting,
        "date_label": date_label,
        "top_action": top_action or None,
        "meetings": meetings[:5],
        "focus_blocks": focus_blocks[:5],
        "open_tasks_count": len(open_tasks),
        "completed_tasks_count": len(done_tasks),
        "spoken": spoken,
    }
