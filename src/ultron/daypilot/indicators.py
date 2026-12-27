"""Five honest, separate, non-gamified indicators & Friction Radar for DayPilot.

- Never collapses metrics into a single gamified score
- Always includes sample sizes and date ranges
- Filters Focus sessions strictly within [date_from, date_to] in user timezone
- Enforces habit.grace_days_per_week cap in Consistency
- Excludes sleep/anchors from Balance and reports planned vs actual task minutes
- Supports ``exclude_career=True`` for strictly non-career cloud Council reviews
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from datetime import date

from ultron.daypilot import DEFAULT_TZ
from ultron.daypilot.models import (
    EnergyLog,
    FocusSession,
    FrictionItem,
    Habit,
    HabitLog,
    IndicatorMetric,
    Task,
    TimeBlock,
)
from ultron.daypilot.privacy import is_career_record
from ultron.daypilot.schedule import utc_iso_to_local_date


def compute_friction_radar(
    tasks: Sequence[Task], *, exclude_career: bool = False
) -> list[FrictionItem]:
    """Identify tasks postponed 2+ times so the coach can unblock friction."""
    items = [
        FrictionItem(
            task_id=t.id,
            title=t.title,
            pillar=t.pillar,
            career_restricted=t.career_restricted or t.pillar == "office",
            postpone_count=t.postpone_count,
            delay_reason=t.delay_reason,
            estimated_min=t.estimated_min,
        )
        for t in tasks
        if t.postpone_count >= 2
        and t.status not in ("done", "archived")
        and (not exclude_career or not is_career_record(t))
    ]
    items.sort(key=lambda x: (-x.postpone_count, x.title))
    return items


def compute_indicators(
    *,
    tasks: Sequence[Task],
    blocks: Sequence[TimeBlock],
    focus_sessions: Sequence[FocusSession],
    habits: Sequence[Habit],
    habit_logs: Sequence[HabitLog],
    energy_logs: Sequence[EnergyLog],
    date_from: str,
    date_to: str,
    tz_name: str = DEFAULT_TZ,
    exclude_career: bool = False,
) -> list[IndicatorMetric]:
    """Compute the 5 separate DayPilot indicators with transparent sample sizes."""
    date_range = f"{date_from} to {date_to}"
    career_task_ids = {t.id for t in tasks if is_career_record(t)}

    # 1. Execution: completed vs scheduled non-archived tasks in range
    scoped_tasks = [
        t
        for t in tasks
        if t.scheduled_date
        and date_from <= t.scheduled_date <= date_to
        and t.status != "archived"
        and (not exclude_career or not is_career_record(t))
    ]
    done_tasks = [t for t in scoped_tasks if t.status == "done"]
    exec_n = len(scoped_tasks)
    exec_val = round((len(done_tasks) / exec_n) * 100, 1) if exec_n else None
    execution = IndicatorMetric(
        key="execution",
        label="Execution",
        value=exec_val,
        unit="%",
        sample_size=exec_n,
        date_range=date_range,
        insufficient_data=exec_n == 0,
        summary=(
            f"{len(done_tasks)} of {exec_n} scheduled tasks completed."
            if exec_n
            else "No scheduled tasks in this window yet."
        ),
        details={"completed": len(done_tasks), "scheduled": exec_n},
    )

    # 2. Focus: completed focus minutes strictly inside [date_from, date_to]
    completed_focus = [
        s
        for s in focus_sessions
        if s.status == "completed"
        and date_from <= utc_iso_to_local_date(s.started_at_utc, tz_name) <= date_to
        and (not exclude_career or s.task_id not in career_task_ids)
    ]
    focus_n = len(completed_focus)
    focus_min = round(sum(s.elapsed_sec for s in completed_focus) / 60.0, 1)
    focus = IndicatorMetric(
        key="focus",
        label="Focus",
        value=focus_min if focus_n else None,
        unit="min",
        sample_size=focus_n,
        date_range=date_range,
        insufficient_data=focus_n == 0,
        summary=(
            f"{focus_min:.0f} deep-focus minutes across {focus_n} completed sessions."
            if focus_n
            else "No completed focus sessions in this window yet."
        ),
        details={"sessions": focus_n, "total_minutes": focus_min},
    )

    # 3. Consistency: rest preserved + grace capped at habit.grace_days_per_week
    grace_cap_by_habit = {h.id: h.grace_days_per_week for h in habits}
    scoped_logs = sorted(
        [hl for hl in habit_logs if date_from <= hl.local_date <= date_to],
        key=lambda hl: hl.local_date,
    )
    cons_n = len(scoped_logs)
    grace_used_by_week: dict[tuple[str, int, int], int] = defaultdict(int)
    preserved_count = 0
    grace_counted = 0
    for hl in scoped_logs:
        if hl.status in ("done", "rest"):
            preserved_count += 1
        elif hl.status == "grace":
            iso = date.fromisoformat(hl.local_date).isocalendar()
            wk_key = (hl.habit_id, iso.year, iso.week)
            cap = grace_cap_by_habit.get(hl.habit_id, 1)
            if grace_used_by_week[wk_key] < cap:
                grace_used_by_week[wk_key] += 1
                preserved_count += 1
                grace_counted += 1

    cons_val = round((preserved_count / cons_n) * 100, 1) if cons_n else None
    consistency = IndicatorMetric(
        key="consistency",
        label="Consistency",
        value=cons_val,
        unit="%",
        sample_size=cons_n,
        date_range=date_range,
        insufficient_data=cons_n == 0,
        summary=(
            f"{preserved_count}/{cons_n} habit check-ins on track (rest & grace kept)."
            if cons_n
            else f"{len(habits)} active habits; log daily check-ins to build trend."
        ),
        details={
            "done": sum(1 for h in scoped_logs if h.status == "done"),
            "rest": sum(1 for h in scoped_logs if h.status == "rest"),
            "grace_applied": grace_counted,
            "missed": sum(1 for h in scoped_logs if h.status == "missed"),
        },
    )

    # 4. Balance: waking-day allocation (excludes sleep/anchors) + planned vs actual
    waking_blocks = [
        b
        for b in blocks
        if date_from <= b.local_date <= date_to
        and b.category != "anchor"
        and (not exclude_career or b.category != "office")
    ]
    by_pillar = {"office": 0, "youtube": 0, "life": 0, "commitment": 0, "buffer": 0}
    for b in waking_blocks:
        dur = max(0, b.end_min - b.start_min)
        if b.category in by_pillar:
            by_pillar[b.category] += dur
    total_waking = sum(by_pillar.values())
    bal_n = len(waking_blocks)
    actual_task_min = sum(t.actual_min for t in scoped_tasks)
    planned_task_min = sum(t.estimated_min for t in scoped_tasks)
    if exclude_career:
        bal_val = (
            round((by_pillar["youtube"] / total_waking) * 100, 1)
            if total_waking
            else None
        )
        bal_unit = "% creator"
        bal_summary = (
            f"Non-career waking allocation (excludes sleep): "
            f"YouTube {by_pillar['youtube']}m, Life/Commitments "
            f"{by_pillar['life'] + by_pillar['commitment']}m, "
            f"Buffer {by_pillar['buffer']}m."
            if bal_n
            else "No non-career waking time blocks logged in this window yet."
        )
    else:
        bal_val = (
            round(((total_waking - by_pillar["office"]) / total_waking) * 100, 1)
            if total_waking
            else None
        )
        bal_unit = "% non-office"
        bal_summary = (
            f"Waking allocation (excludes sleep): Office {by_pillar['office']}m, "
            f"YouTube {by_pillar['youtube']}m, Life/Commitments "
            f"{by_pillar['life'] + by_pillar['commitment']}m, "
            f"Buffer {by_pillar['buffer']}m "
            f"(planned {planned_task_min}m vs actual {actual_task_min}m)."
            if bal_n
            else "No waking time blocks logged in this window yet."
        )
    balance = IndicatorMetric(
        key="balance",
        label="Balance",
        value=bal_val,
        unit=bal_unit,
        sample_size=bal_n,
        date_range=date_range,
        insufficient_data=bal_n == 0,
        summary=bal_summary,
        details={
            "minutes_by_category": by_pillar,
            "total_waking_min": total_waking,
            "planned_task_min": planned_task_min,
            "actual_task_min": actual_task_min,
        },
    )

    # 5. Recovery & Energy: avg sleep + energy (never rewards sleep sacrifice)
    scoped_energy = [e for e in energy_logs if date_from <= e.local_date <= date_to]
    sleep_vals = [
        e.sleep_min_actual
        for e in scoped_energy
        if e.sleep_min_actual is not None
    ]
    energy_vals = [
        v
        for e in scoped_energy
        for v in (e.morning_energy, e.evening_energy)
        if v is not None
    ]
    rec_n = len(sleep_vals)
    avg_sleep = round(sum(sleep_vals) / len(sleep_vals), 0) if sleep_vals else None
    avg_energy = round(sum(energy_vals) / len(energy_vals), 2) if energy_vals else None
    recovery = IndicatorMetric(
        key="recovery",
        label="Recovery & Energy",
        value=avg_sleep,
        unit="min avg sleep",
        sample_size=rec_n,
        date_range=date_range,
        insufficient_data=avg_sleep is None,
        summary=(
            f"Avg sleep {avg_sleep:.0f}m ({avg_sleep / 60:.1f}h)"
            + (f" · avg energy {avg_energy:.1f}/5" if avg_energy is not None else "")
            + f" over {rec_n} logged nights."
            if avg_sleep is not None
            else "Log sleep & morning/evening energy to track recovery."
        ),
        details={"avg_sleep_min": avg_sleep, "avg_energy": avg_energy},
    )

    return [execution, focus, consistency, balance, recovery]
