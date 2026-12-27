"""Capacity, time-block overlap validation, Top-3 cap, and rollover triage.

Pure domain module: zero database, framework, or LLM dependencies.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from ultron.daypilot.models import (
    OverlapConflict,
    OverlapSuggestion,
    RolloverItem,
    Task,
    TimeBlock,
)
from ultron.daypilot.sleep import format_minutes_hhmm

DAY_START_MIN = 6 * 60 + 15  # 06:15
DAY_END_MIN = 22 * 60 + 30  # 22:30
MAX_TOP3_TASKS = 3
MAX_FROGS_PER_DAY = 1


def find_free_slots(
    existing: Sequence[TimeBlock],
    duration_min: int,
    *,
    window_start: int = DAY_START_MIN,
    window_end: int = DAY_END_MIN,
    max_suggestions: int = 3,
) -> list[OverlapSuggestion]:
    """Find non-overlapping free slots of at least ``duration_min`` within the day."""
    sorted_blocks = sorted(existing, key=lambda b: (b.start_min, b.end_min))
    cursor = window_start
    suggestions: list[OverlapSuggestion] = []
    for blk in sorted_blocks:
        if blk.end_min <= window_start:
            continue
        if blk.start_min >= window_end:
            break
        gap_start = max(cursor, window_start)
        gap_end = min(blk.start_min, window_end)
        if gap_end - gap_start >= duration_min:
            end_slot = gap_start + duration_min
            suggestions.append(
                OverlapSuggestion(
                    start_min=gap_start,
                    end_min=end_slot,
                    label=f"{format_minutes_hhmm(gap_start)}–{format_minutes_hhmm(end_slot)}",
                )
            )
            if len(suggestions) >= max_suggestions:
                return suggestions
        cursor = max(cursor, blk.end_min)
    if window_end - cursor >= duration_min and len(suggestions) < max_suggestions:
        end_slot = cursor + duration_min
        suggestions.append(
            OverlapSuggestion(
                start_min=cursor,
                end_min=end_slot,
                label=f"{format_minutes_hhmm(cursor)}–{format_minutes_hhmm(end_slot)}",
            )
        )
    return suggestions


def validate_no_overlap(
    existing: Sequence[TimeBlock],
    candidate_start: int,
    candidate_end: int,
    *,
    exclude_id: str | None = None,
) -> OverlapConflict | None:
    """Validate that ``[candidate_start, candidate_end)`` has no overlap."""
    if candidate_end <= candidate_start:
        raise ValueError("end_min must be strictly greater than start_min")
    filtered = [b for b in existing if b.id != exclude_id]
    for blk in filtered:
        if candidate_start < blk.end_min and candidate_end > blk.start_min:
            duration = candidate_end - candidate_start
            suggestions = find_free_slots(filtered, duration)
            return OverlapConflict(
                conflicting_block=blk,
                message=(
                    f"Overlaps with '{blk.title}' "
                    f"({format_minutes_hhmm(blk.start_min)}–{format_minutes_hhmm(blk.end_min)})."
                ),
                suggestions=suggestions,
            )
    return None


def enforce_top3_cap(
    tasks: Sequence[Task],
    scheduled_date: str | None,
    new_tier: str,
    is_frog: bool,
    *,
    exclude_task_id: str | None = None,
) -> None:
    """Enforce hard daily cap: max 1 Frog and max 3 Top-3 (frog + core) tasks."""
    if not scheduled_date:
        return
    if new_tier not in ("frog", "core") and not is_frog:
        return

    day_active = [
        t
        for t in tasks
        if t.id != exclude_task_id
        and t.scheduled_date == scheduled_date
        and t.status not in ("done", "archived")
    ]
    effective_frog = is_frog or new_tier == "frog"
    if effective_frog:
        existing_frogs = [
            t for t in day_active if t.is_frog or t.priority_tier == "frog"
        ]
        if len(existing_frogs) >= MAX_FROGS_PER_DAY:
            raise ValueError(
                f"Daily Frog already set ('{existing_frogs[0].title}'). "
                "Complete or demote it before picking another Frog."
            )
    top3_count = sum(
        1 for t in day_active if t.is_frog or t.priority_tier in ("frog", "core")
    )
    if top3_count >= MAX_TOP3_TASKS:
        raise ValueError(
            "Top-3 daily priority cap reached (1 Frog + 2 Core). "
            "Move a task to Normal or complete one first."
        )


def detect_rollover_items(
    tasks: Sequence[Task],
    today_local: str,
) -> list[RolloverItem]:
    """Return incomplete tasks scheduled before ``today_local`` for triage."""
    items: list[RolloverItem] = []
    for t in tasks:
        if (
            t.scheduled_date
            and t.scheduled_date < today_local
            and t.status in ("todo", "in_progress", "postponed")
        ):
            items.append(
                RolloverItem(
                    task_id=t.id,
                    title=t.title,
                    pillar=t.pillar,
                    scheduled_date=t.scheduled_date,
                    postpone_count=t.postpone_count,
                    estimated_min=t.estimated_min,
                )
            )
    items.sort(key=lambda r: (r.scheduled_date, -r.postpone_count))
    return items


def compute_creator_capacity(
    blocks: Sequence[TimeBlock],
    *,
    ceiling_min: int = 240,
    heavy_workday: bool = False,
) -> dict[str, Any]:
    """Compute creator-block minutes against weekday ceiling (not obligation)."""
    effective_ceiling = min(ceiling_min, 90) if heavy_workday else ceiling_min
    planned_min = sum(
        max(0, b.end_min - b.start_min) for b in blocks if b.category == "youtube"
    )
    return {
        "planned_min": planned_min,
        "ceiling_min": effective_ceiling,
        "base_ceiling_min": ceiling_min,
        "heavy_workday": heavy_workday,
        "over_ceiling": planned_min > effective_ceiling,
        "remaining_min": max(0, effective_ceiling - planned_min),
    }
