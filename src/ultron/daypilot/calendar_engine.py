"""Pure Python Calendar Engine for DayPilot (zero DB/FastAPI/LLM deps).

Provides:
- Date-range calendar aggregation (time blocks, scheduled tasks, commitments,
  YouTube publish deadlines, goal milestones, and free time slots).
- Weekday/Weekend blueprint materializer with overlap safety.
- Clone Yesterday selector (filtering out protected blocks and completed-task blocks).
- Privacy-safe RFC-5545 ``.ics`` export (``include_office=False`` by default)
  and line-unfolding ``.ics`` parser supporting ``TZID``, UTC ``Z``, floating
  local times, and ``VALUE=DATE`` all-day events with ``UID`` deduplication.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import date, datetime, timedelta, timezone
from typing import Any

from ultron.daypilot.capacity import find_free_slots, validate_no_overlap
from ultron.daypilot.models import (
    Commitment,
    Goal,
    Task,
    TimeBlock,
    TimeBlockCreate,
    TimetableTemplateBlock,
    VideoProject,
)
from ultron.daypilot.schedule import resolve_tz
from ultron.daypilot.sleep import parse_hhmm

MAX_ICS_BYTES = 1024 * 1024  # 1 MB upload cap


def _date_span(start_date: str, end_date: str) -> list[str]:
    start = date.fromisoformat(start_date)
    end = date.fromisoformat(end_date)
    if end < start:
        raise ValueError("end_date must be on or after start_date")
    if (end - start).days > 92:
        raise ValueError("Calendar range cannot exceed 93 days")
    out: list[str] = []
    cur = start
    while cur <= end:
        out.append(cur.isoformat())
        cur += timedelta(days=1)
    return out


def build_calendar_range(
    *,
    start_date: str,
    end_date: str,
    blocks: Sequence[TimeBlock],
    tasks: Sequence[Task],
    commitments: Sequence[Commitment],
    videos: Sequence[VideoProject],
    goals: Sequence[Goal],
) -> dict[str, Any]:
    """Aggregate all DayPilot entities across ``[start_date, end_date]`` by date."""
    dates = _date_span(start_date, end_date)
    date_set = set(dates)

    blocks_by_date: dict[str, list[TimeBlock]] = {d: [] for d in dates}
    for blk in blocks:
        if blk.local_date in date_set:
            blocks_by_date[blk.local_date].append(blk)

    tasks_by_date: dict[str, list[Task]] = {d: [] for d in dates}
    for task in tasks:
        if task.scheduled_date in date_set and task.status != "archived":
            tasks_by_date[task.scheduled_date].append(task)

    commitments_by_date: dict[str, list[Commitment]] = {d: [] for d in dates}
    for comm in commitments:
        if comm.due_date in date_set:
            commitments_by_date[comm.due_date].append(comm)

    videos_by_date: dict[str, list[dict[str, Any]]] = {d: [] for d in dates}
    for vid in videos:
        if vid.target_publish_date in date_set:
            videos_by_date[vid.target_publish_date].append(
                {
                    "id": vid.id,
                    "channel_id": vid.channel_id,
                    "title": vid.title,
                    "format": vid.format,
                    "stage": vid.stage,
                    "target_publish_date": vid.target_publish_date,
                }
            )

    milestones_by_date: dict[str, list[dict[str, Any]]] = {d: [] for d in dates}
    for goal in goals:
        for ms in goal.milestones:
            ms_date = ms.due_date or goal.target_date
            if ms_date in date_set:
                milestones_by_date[ms_date].append(
                    {
                        "id": ms.id,
                        "goal_id": goal.id,
                        "goal_title": goal.title,
                        "area": goal.area,
                        "title": ms.title,
                        "due_date": ms_date,
                        "done": ms.done,
                    }
                )

    days_payload: list[dict[str, Any]] = []
    for d in dates:
        day_blocks = sorted(blocks_by_date[d], key=lambda b: (b.start_min, b.end_min))
        day_tasks = tasks_by_date[d]
        free_slots = find_free_slots(day_blocks, 30, max_suggestions=5)
        done_count = sum(1 for t in day_tasks if t.status == "done")
        days_payload.append(
            {
                "local_date": d,
                "blocks": [b.model_dump() for b in day_blocks],
                "tasks": [t.model_dump() for t in day_tasks],
                "commitments": [c.model_dump() for c in commitments_by_date[d]],
                "video_deadlines": videos_by_date[d],
                "milestones": milestones_by_date[d],
                "free_slots": [s.model_dump() for s in free_slots],
                "stats": {
                    "blocks_count": len(day_blocks),
                    "tasks_total": len(day_tasks),
                    "tasks_done": done_count,
                    "commitments_pending": sum(
                        1 for c in commitments_by_date[d] if c.status == "pending"
                    ),
                },
            }
        )

    return {
        "start_date": start_date,
        "end_date": end_date,
        "days": days_payload,
    }


def materialize_template_blocks(
    *,
    template_blocks: Sequence[TimetableTemplateBlock],
    start_date: str,
    days: int,
    existing_by_date: dict[str, list[TimeBlock]],
) -> tuple[list[TimeBlockCreate], list[str]]:
    """Convert blueprint blocks into non-overlapping ``TimeBlockCreate`` items."""
    start = date.fromisoformat(start_date)
    to_create: list[TimeBlockCreate] = []
    skipped: list[str] = []

    for offset in range(days):
        day_str = (start + timedelta(days=offset)).isoformat()
        day_existing = list(existing_by_date.get(day_str, []))
        for tpl in template_blocks:
            s_min = parse_hhmm(tpl.start_hhmm)
            e_min = parse_hhmm(tpl.end_hhmm)
            if e_min <= s_min:
                skipped.append(f"{day_str} {tpl.title}: invalid time range")
                continue
            conflict = validate_no_overlap(day_existing, s_min, e_min)
            if conflict is not None:
                skipped.append(
                    f"{day_str} {tpl.start_hhmm}-{tpl.end_hhmm} "
                    f"'{tpl.title}' ({conflict.message})"
                )
                continue
            candidate = TimeBlockCreate(
                local_date=day_str,
                start_min=s_min,
                end_min=e_min,
                category=tpl.category,
                title=tpl.title,
                protected=tpl.protected,
            )
            to_create.append(candidate)
            day_existing.append(
                TimeBlock(
                    id=f"tmp_{len(day_existing)}",
                    local_date=day_str,
                    start_min=s_min,
                    end_min=e_min,
                    category=tpl.category,
                    title=tpl.title,
                    protected=tpl.protected,
                )
            )
    return to_create, skipped


def select_clone_yesterday_blocks(
    *,
    yesterday_blocks: Sequence[TimeBlock],
    target_date: str,
    existing_target_blocks: Sequence[TimeBlock],
    done_task_ids: set[str],
    include_protected: bool = False,
) -> tuple[list[TimeBlockCreate], list[str]]:
    """Select non-protected, non-completed yesterday blocks to clone."""
    day_existing = list(existing_target_blocks)
    to_create: list[TimeBlockCreate] = []
    skipped: list[str] = []

    for blk in sorted(yesterday_blocks, key=lambda b: (b.start_min, b.end_min)):
        if blk.protected and not include_protected:
            continue
        if blk.task_id and blk.task_id in done_task_ids:
            skipped.append(f"'{blk.title}' (linked task already done)")
            continue
        conflict = validate_no_overlap(day_existing, blk.start_min, blk.end_min)
        if conflict is not None:
            skipped.append(f"'{blk.title}' ({conflict.message})")
            continue
        candidate = TimeBlockCreate(
            local_date=target_date,
            start_min=blk.start_min,
            end_min=blk.end_min,
            category=blk.category,
            title=blk.title,
            protected=blk.protected,
            task_id=blk.task_id,
            commitment_id=blk.commitment_id,
        )
        to_create.append(candidate)
        day_existing.append(
            TimeBlock(
                id=f"tmp_clone_{len(day_existing)}",
                local_date=target_date,
                start_min=blk.start_min,
                end_min=blk.end_min,
                category=blk.category,
                title=blk.title,
                protected=blk.protected,
            )
        )
    return to_create, skipped


# ── RFC-5545 .ics Export & Import ────────────────────────────────────────────


def _ics_escape(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
        .replace(",", "\\,")
        .replace(";", "\\;")
    )


def _ics_unescape(text: str) -> str:
    return (
        text.replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
    )


def _fold_ics_line(line: str) -> str:
    """Fold an iCalendar line at 75 octets per RFC-5545 section 3.1."""
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return line
    chunks: list[str] = []
    cur = ""
    limit = 75
    for ch in line:
        nxt = cur + ch
        if len(nxt.encode("utf-8")) > limit:
            chunks.append(cur)
            cur = ch
            limit = 74  # account for leading space on continuation lines
        else:
            cur = nxt
    if cur:
        chunks.append(cur)
    return "\r\n ".join(chunks)


def export_blocks_to_ics(
    blocks: Sequence[TimeBlock],
    *,
    tz_name: str,
    include_office: bool = False,
) -> str:
    """Serialize DayPilot time blocks to an RFC-5545 ``.ics`` calendar string.

    Confidential ``office`` blocks are excluded unless ``include_office=True``.
    """
    dtstamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Open-Ultron//DayPilot//EN",
        "CALSCALE:GREGORIAN",
        f"X-WR-TIMEZONE:{tz_name}",
    ]
    for blk in sorted(blocks, key=lambda b: (b.local_date, b.start_min)):
        if blk.category == "office" and not include_office:
            continue
        d = date.fromisoformat(blk.local_date)
        s_h, s_m = divmod(blk.start_min, 60)
        e_h, e_m = divmod(min(blk.end_min, 1439), 60)
        dtstart = f"{d.strftime('%Y%m%d')}T{s_h:02d}{s_m:02d}00"
        dtend = f"{d.strftime('%Y%m%d')}T{e_h:02d}{e_m:02d}00"
        uid = blk.ics_uid or f"dp-block-{blk.id}@daypilot.local"
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{uid}",
                f"DTSTAMP:{dtstamp}",
                f"DTSTART;TZID={tz_name}:{dtstart}",
                f"DTEND;TZID={tz_name}:{dtend}",
                f"SUMMARY:{_ics_escape(blk.title)}",
                f"CATEGORIES:{blk.category.upper()}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold_ics_line(ln) for ln in lines) + "\r\n"


def _unfold_ics(ics_text: str) -> list[str]:
    normalized = ics_text.replace("\r\n", "\n").replace("\r", "\n")
    # RFC-5545 line unfolding: CRLF/LF followed by single space or tab
    unfolded = re.sub(r"\n[ \t]", "", normalized)
    return [ln for ln in unfolded.split("\n") if ln.strip()]


def _parse_ics_dt(
    value: str, params: str, default_tz: str
) -> tuple[str, int, bool] | None:
    """Parse DTSTART/DTEND into ``(local_date, minutes_from_midnight, is_all_day)``."""
    val = value.strip()
    target_tz = resolve_tz(default_tz)

    # All-day VALUE=DATE or 8-digit YYYYMMDD
    if "VALUE=DATE" in params.upper() or (len(val) == 8 and val.isdigit()):
        try:
            d = datetime.strptime(val[:8], "%Y%m%d").date()
            return d.isoformat(), 0, True
        except ValueError:
            return None

    # UTC timestamp YYYYMMDDTHHMMSSZ
    if val.endswith("Z"):
        try:
            dt_utc = datetime.strptime(val, "%Y%m%dT%H%M%SZ").replace(
                tzinfo=timezone.utc
            )
            dt_local = dt_utc.astimezone(target_tz)
            return (
                dt_local.strftime("%Y-%m-%d"),
                dt_local.hour * 60 + dt_local.minute,
                False,
            )
        except ValueError:
            return None

    # TZID or floating local timestamp YYYYMMDDTHHMMSS
    m_tz = re.search(r"TZID=([^;:]+)", params, re.I)
    src_tz = resolve_tz(m_tz.group(1).strip('"')) if m_tz else target_tz
    try:
        dt_naive = datetime.strptime(val[:15], "%Y%m%dT%H%M%S")
    except ValueError:
        return None
    dt_src = dt_naive.replace(tzinfo=src_tz)
    dt_local = dt_src.astimezone(target_tz)
    return (
        dt_local.strftime("%Y-%m-%d"),
        dt_local.hour * 60 + dt_local.minute,
        False,
    )


def parse_ics_events(ics_text: str, *, default_tz: str) -> list[TimeBlockCreate]:
    """Parse VEVENT items from RFC-5545 ``.ics`` into ``TimeBlockCreate`` items."""
    lines = _unfold_ics(ics_text)
    events: list[dict[str, tuple[str, str]]] = []
    cur: dict[str, tuple[str, str]] | None = None

    for line in lines:
        upper = line.upper()
        if upper == "BEGIN:VEVENT":
            cur = {}
            continue
        if upper == "END:VEVENT":
            if cur is not None:
                events.append(cur)
            cur = None
            continue
        if cur is None or ":" not in line:
            continue
        left, val = line.split(":", 1)
        if ";" in left:
            prop, params = left.split(";", 1)
        else:
            prop, params = left, ""
        cur[prop.upper()] = (val, params)

    out: list[TimeBlockCreate] = []
    for ev in events:
        if "DTSTART" not in ev:
            continue
        s_parsed = _parse_ics_dt(ev["DTSTART"][0], ev["DTSTART"][1], default_tz)
        if s_parsed is None:
            continue
        local_date, start_min, is_all_day = s_parsed

        if is_all_day:
            start_min = 9 * 60
            end_min = 9 * 60 + 30
        elif "DTEND" in ev:
            e_parsed = _parse_ics_dt(ev["DTEND"][0], ev["DTEND"][1], default_tz)
            if e_parsed is not None and e_parsed[0] == local_date:
                end_min = max(e_parsed[1], start_min + 15)
            else:
                end_min = min(start_min + 60, 1440)
        else:
            end_min = min(start_min + 45, 1440)

        end_min = min(max(end_min, start_min + 5), 1440)
        raw_title = (
            _ics_unescape(ev["SUMMARY"][0]) if "SUMMARY" in ev else "Imported Event"
        )
        title = (
            f"[All-Day] {raw_title}"
            if is_all_day and not raw_title.startswith("[All-Day]")
            else raw_title
        )
        uid = ev["UID"][0].strip() if "UID" in ev else None
        raw_cat = ev["CATEGORIES"][0].strip().lower() if "CATEGORIES" in ev else ""
        valid_cats = ("office", "youtube", "life", "commitment", "anchor", "buffer")
        category = raw_cat if raw_cat in valid_cats else "life"
        out.append(
            TimeBlockCreate(
                local_date=local_date,
                start_min=start_min,
                end_min=end_min,
                category=category,  # type: ignore[arg-type]
                title=title[:200],
                protected=False,
                ics_uid=uid,
            )
        )
    return out
