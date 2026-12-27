"""Proactive Smart Nudges & 'Rebalance Rest of Today' engine (Plan 18 #8).

Deterministic, zero-LLM drift detection that respects quiet hours:
- ``block_overrun``: non-protected block ended >= 15m ago with open task.
- ``rollover_pileup``: >= 3 unfinished tasks have been postponed 2+ times.
- ``creator_over_ceiling``: today's YouTube blocks exceed ``creator_ceiling_min``.

``propose_rebalance_today`` keeps all past blocks and protected anchors intact,
packs remaining unfinished tasks into open slots from ``round_up_15(now_min)``
until ``bedtime - 45``, and returns an approval-gated ``propose_day_plan`` action.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo


def _hhmm_to_min(hhmm: str, default: int) -> int:
    try:
        h, m = hhmm.split(":")
        return max(0, min(1440, int(h) * 60 + int(m)))
    except Exception:
        return default


def _in_quiet_hours(now_min: int, quiet_start: int, quiet_end: int) -> bool:
    if quiet_start == quiet_end:
        return False
    if quiet_start < quiet_end:
        return quiet_start <= now_min < quiet_end
    return now_min >= quiet_start or now_min < quiet_end


def _fmt_min(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def detect_nudges(
    repo: DayPilotRepo | None = None,
    local_date: str | None = None,
    now_min: int | None = None,
) -> dict[str, Any]:
    """Return active schedule-drift nudges for today (empty during quiet hours)."""
    r = repo or get_daypilot_repo()
    day = local_date or date.today().isoformat()
    if now_min is None:
        now_dt = datetime.now()
        now_min = now_dt.hour * 60 + now_dt.minute

    settings = r.get_settings()
    q_start = _hhmm_to_min(settings.quiet_start_hhmm, 22 * 60 + 30)
    q_end = _hhmm_to_min(settings.quiet_end_hhmm, 6 * 60 + 15)
    quiet = _in_quiet_hours(now_min, q_start, q_end)
    if quiet:
        return {"local_date": day, "quiet_hours": True, "nudges": []}

    blocks = r.list_blocks(day)
    tasks = [t for t in r.list_tasks() if t.status != "archived"]
    task_map = {t.id: t for t in tasks}

    nudges: list[dict[str, Any]] = []

    # 1. Block overrun: ended >= 15 min ago with unfinished linked task
    overruns = []
    for b in blocks:
        if b.protected or b.end_min + 15 > now_min:
            continue
        linked = task_map.get(b.task_id) if b.task_id else None
        if linked and linked.status in ("todo", "in_progress"):
            overruns.append((b, linked))
    if overruns:
        first_b, first_t = overruns[0]
        nudges.append(
            {
                "id": f"overrun:{day}:{first_b.id}",
                "kind": "block_overrun",
                "severity": "medium",
                "title": f"{len(overruns)} block(s) slipped past schedule",
                "detail": (
                    f"'{first_t.title}' ended at {_fmt_min(first_b.end_min)} "
                    "and is still open. Rebalance the rest of today?"
                ),
                "action_label": "Rebalance Today",
            }
        )

    # 2. Rollover pileup: >= 3 unfinished tasks postponed 2+ times
    pileup = [
        t
        for t in tasks
        if t.status in ("todo", "in_progress") and t.postpone_count >= 2
    ]
    if len(pileup) >= 3:
        nudges.append(
            {
                "id": f"pileup:{day}:{len(pileup)}",
                "kind": "rollover_pileup",
                "severity": "medium",
                "title": f"{len(pileup)} tasks postponed multiple times",
                "detail": (
                    "Want me to pack your highest-priority unfinished tasks "
                    "into today's open slots?"
                ),
                "action_label": "Rebalance Today",
            }
        )

    # 3. Creator ceiling warning
    yt_min = sum(
        max(0, b.end_min - b.start_min) for b in blocks if b.category == "youtube"
    )
    ceiling = settings.creator_ceiling_min
    if yt_min > ceiling:
        nudges.append(
            {
                "id": f"ceiling:{day}:{yt_min}",
                "kind": "creator_over_ceiling",
                "severity": "low",
                "title": f"Creator blocks ({yt_min}m) exceed {ceiling}m ceiling",
                "detail": (
                    "Consider trimming or shifting one YouTube block "
                    "to protect recovery."
                ),
                "action_label": "Rebalance Today",
            }
        )

    return {"local_date": day, "quiet_hours": False, "nudges": nudges}


def propose_rebalance_today(
    repo: DayPilotRepo | None = None,
    local_date: str | None = None,
    now_min: int | None = None,
) -> dict[str, Any]:
    """Pack open tasks into remaining slots without touching past/protected blocks."""
    r = repo or get_daypilot_repo()
    day = local_date or date.today().isoformat()
    if now_min is None:
        now_dt = datetime.now()
        now_min = now_dt.hour * 60 + now_dt.minute

    settings = r.get_settings()
    bedtime_min = _hhmm_to_min(settings.bedtime_hhmm, 22 * 60 + 30)
    end_limit = max(now_min + 30, bedtime_min - 45)
    cursor = ((now_min + 14) // 15) * 15  # round up to next 15-min mark

    existing_blocks = r.list_blocks(day)
    # Keep past blocks and future protected/existing blocks as occupied intervals
    occupied = sorted(
        [(b.start_min, b.end_min) for b in existing_blocks if b.end_min > cursor],
        key=lambda x: x[0],
    )
    already_scheduled_task_ids = {
        b.task_id for b in existing_blocks if b.task_id and b.end_min > cursor
    }

    # Unfinished tasks eligible for today
    tier_rank = {"frog": 0, "core": 1, "normal": 2, "backlog": 3}
    candidates = [
        t
        for t in r.list_tasks()
        if t.status in ("todo", "in_progress")
        and t.id not in already_scheduled_task_ids
        and (t.scheduled_date is None or t.scheduled_date <= day)
    ]
    candidates.sort(
        key=lambda t: (
            0 if t.is_frog else 1,
            tier_rank.get(t.priority_tier, 3),
            -t.postpone_count,
        )
    )

    yt_used = sum(
        max(0, b.end_min - b.start_min)
        for b in existing_blocks
        if b.category == "youtube"
    )
    yt_ceiling = settings.creator_ceiling_min

    # Compute free gaps between cursor and end_limit
    gaps: list[list[int]] = []
    pos = cursor
    for s, e in occupied:
        if s > pos:
            gaps.append([pos, min(s, end_limit)])
        pos = max(pos, e)
        if pos >= end_limit:
            break
    if pos < end_limit:
        gaps.append([pos, end_limit])

    proposed_blocks: list[dict[str, Any]] = []
    for task in candidates[:8]:
        dur = max(20, min(90, int(task.estimated_min or 45)))
        if task.pillar == "youtube" and yt_used + dur > yt_ceiling:
            continue
        placed = False
        for gap in gaps:
            if gap[1] - gap[0] >= dur:
                start_m = gap[0]
                end_m = start_m + dur
                gap[0] = end_m + 10  # 10m transition buffer
                proposed_blocks.append(
                    {
                        "local_date": day,
                        "start_min": start_m,
                        "end_min": end_m,
                        "category": task.pillar,
                        "title": task.title,
                        "protected": False,
                        "task_id": task.id,
                    }
                )
                if task.pillar == "youtube":
                    yt_used += dur
                placed = True
                break
        if not placed:
            continue

    if not proposed_blocks:
        return {
            "ok": True,
            "local_date": day,
            "action_id": None,
            "proposed_blocks": [],
            "summary": (
                f"Your remaining schedule for {day} is already well packed — "
                "no extra slots needed."
            ),
        }

    plan_payload = {
        "local_date": day,
        "blocks": proposed_blocks,
        "new_tasks": [],
        "task_updates": [],
    }
    summary = (
        f"Rebalance {day}: pack {len(proposed_blocks)} open task(s) into slots "
        f"from {_fmt_min(cursor)} to {_fmt_min(end_limit)}."
    )
    action = r.create_pending_action("day_plan", summary, plan_payload)
    preview = ", ".join(
        f"{b['title']} ({_fmt_min(b['start_min'])}–{_fmt_min(b['end_min'])})"
        for b in proposed_blocks[:4]
    )
    return {
        "ok": True,
        "local_date": day,
        "action_id": action.action_id,
        "action_type": "propose_day_plan",
        "proposed_blocks": proposed_blocks,
        "summary": f"Drafted rebalance for {day}: {preview}.",
    }
