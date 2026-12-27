"""Weekly Executive Review & Spoken Trend Digest (Plan 18 #9).

Aggregates the last 7 days of DayPilot SQLite data into an executive scorecard:
- Deep work, office, YouTube, and life hours
- Task completion rate & postponed count
- YouTube shipping velocity
- Habit completion rate & top streak
- Top bottleneck & Monday carryover candidates
- Ready-to-speak 3-sentence executive summary
"""

from __future__ import annotations

from collections import Counter
from datetime import date, timedelta
from typing import Any

from ultron.daypilot.models import TaskUpdate
from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo


def _next_monday_iso(ref_day: date) -> str:
    days_ahead = (7 - ref_day.weekday()) % 7
    if days_ahead == 0:
        days_ahead = 7
    return (ref_day + timedelta(days=days_ahead)).isoformat()


def build_weekly_review(
    repo: DayPilotRepo | None = None,
    end_date: str | None = None,
    *,
    mask_career: bool = False,
) -> dict[str, Any]:
    """Compute a 7-day executive scorecard and spoken digest."""
    r = repo or get_daypilot_repo()
    end_d = date.fromisoformat(end_date) if end_date else date.today()
    start_d = end_d - timedelta(days=6)
    days = [(start_d + timedelta(days=i)).isoformat() for i in range(7)]
    start_iso, end_iso = days[0], days[-1]

    # Hours by category
    cat_min: Counter[str] = Counter()
    for d in days:
        for b in r.list_blocks(d):
            cat_min[b.category] += max(0, b.end_min - b.start_min)

    office_hours = round(cat_min["office"] / 60.0, 1)
    youtube_hours = round(cat_min["youtube"] / 60.0, 1)
    life_hours = round((cat_min["life"] + cat_min["anchor"]) / 60.0, 1)
    deep_work_hours = round((cat_min["office"] + cat_min["youtube"]) / 60.0, 1)

    # Tasks in window
    all_tasks = [t for t in r.list_tasks() if t.status != "archived"]
    completed = [
        t
        for t in all_tasks
        if t.status == "done"
        and (
            (t.scheduled_date and start_iso <= t.scheduled_date <= end_iso)
            or (t.updated_at[:10] >= start_iso and t.updated_at[:10] <= end_iso)
        )
    ]
    open_tasks = [t for t in all_tasks if t.status in ("todo", "in_progress")]
    postponed = [t for t in open_tasks if t.postpone_count > 0]
    total_considered = len(completed) + len(
        [
            t
            for t in open_tasks
            if t.scheduled_date and start_iso <= t.scheduled_date <= end_iso
        ]
    )
    completion_rate = (
        round((len(completed) / total_considered) * 100) if total_considered > 0 else 0
    )

    # Videos
    videos = r.list_videos()
    videos_shipped = len([v for v in videos if v.stage == "published"])
    videos_in_progress = len(
        [v for v in videos if v.stage not in ("idea", "published")]
    )

    # Habits
    habits = [h for h in r.list_habits() if h.active]
    all_logs = r.list_habit_logs()
    habit_done = 0
    habit_possible = len(habits) * 7
    best_habit_name: str | None = None
    best_habit_count = 0
    for h in habits:
        done_cnt = sum(
            1
            for lg in all_logs
            if lg.habit_id == h.id
            and start_iso <= lg.local_date <= end_iso
            and lg.status in ("done", "grace")
        )
        habit_done += done_cnt
        if done_cnt > best_habit_count:
            best_habit_count = done_cnt
            best_habit_name = h.title
    habit_pct = round((habit_done / habit_possible) * 100) if habit_possible > 0 else 0

    # Bottleneck
    if postponed:
        pillar_counts = Counter(t.pillar for t in postponed)
        top_pillar, cnt = pillar_counts.most_common(1)[0]
        top_bottleneck = f"{cnt} postponed task(s) in {top_pillar}"
    elif completion_rate < 60 and total_considered > 0:
        top_bottleneck = (
            f"Completion rate at {completion_rate}% — consider smaller blocks"
        )
    else:
        top_bottleneck = "No major bottleneck — strong execution rhythm"

    # Monday carryover top 3
    tier_rank = {"frog": 0, "core": 1, "normal": 2, "backlog": 3}
    carryover = sorted(
        open_tasks,
        key=lambda t: (
            0 if t.is_frog else 1,
            tier_rank.get(t.priority_tier, 3),
            -t.postpone_count,
        ),
    )[:3]

    monday_iso = _next_monday_iso(end_d)
    carryover_items = [
        {
            "id": t.id,
            "title": (
                "[Career-restricted task]"
                if mask_career and t.career_restricted
                else t.title
            ),
            "pillar": t.pillar,
            "priority_tier": t.priority_tier,
            "postpone_count": t.postpone_count,
        }
        for t in carryover
    ]

    spoken_summary = (
        f"This week you completed {len(completed)} tasks "
        f"({completion_rate}% completion) and logged {deep_work_hours} deep work "
        f"hours ({office_hours}h office, {youtube_hours}h YouTube). "
        f"Habit consistency was {habit_pct}%, with {videos_shipped} video(s) "
        f"shipped and {videos_in_progress} in progress. "
        f"Top focus area: {top_bottleneck}."
    )

    return {
        "start_date": start_iso,
        "end_date": end_iso,
        "next_monday": monday_iso,
        "deep_work_hours": deep_work_hours,
        "office_hours": office_hours,
        "youtube_hours": youtube_hours,
        "life_hours": life_hours,
        "tasks_completed": len(completed),
        "tasks_postponed": len(postponed),
        "completion_rate_pct": completion_rate,
        "videos_shipped": videos_shipped,
        "videos_in_progress": videos_in_progress,
        "habit_completion_pct": habit_pct,
        "top_streak_habit": best_habit_name,
        "top_bottleneck": top_bottleneck,
        "monday_carryover_candidates": carryover_items,
        "spoken_summary": spoken_summary,
    }


def apply_monday_carryover(
    task_ids: list[str],
    repo: DayPilotRepo | None = None,
    target_date: str | None = None,
) -> dict[str, Any]:
    """Schedule selected unfinished tasks onto next Monday (or target_date)."""
    r = repo or get_daypilot_repo()
    monday = target_date or _next_monday_iso(date.today())
    task_map = {t.id: t for t in r.list_tasks()}
    moved: list[dict[str, str]] = []
    for tid in task_ids:
        t = task_map.get(tid)
        if t and t.status in ("todo", "in_progress"):
            r.update_task(tid, TaskUpdate(scheduled_date=monday, status="todo"))
            moved.append({"id": t.id, "title": t.title})
    return {
        "ok": True,
        "target_date": monday,
        "moved_count": len(moved),
        "moved": moved,
    }
