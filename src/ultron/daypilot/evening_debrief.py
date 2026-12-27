"""60-Second Evening Debrief & Tomorrow Auto-Prep engine (Plan 18 #2).

Idempotent shutdown ritual:
1. Snapshot today's completed tasks, unfinished scheduled tasks, focus minutes,
   and existing evening check-in.
2. Complete debrief: mark selected tasks done, roll over unfinished tasks to
   tomorrow (idempotently — never double-rolling tasks already scheduled for
   tomorrow), upsert evening check-in, and optionally draft tomorrow's best day
   as a single approval-gated ``propose_day_plan`` pending action.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from pydantic import BaseModel, Field

from ultron.daypilot.models import DailyCheckin, TaskUpdate
from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo


class EveningDebriefRequest(BaseModel):
    local_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    completed_task_ids: list[str] = Field(default_factory=list)
    rollover_task_ids: list[str] | None = None
    rollover_all_unfinished: bool = True
    evening_wins: str = Field(default="", max_length=1200)
    evening_carry_note: str = Field(default="", max_length=1200)
    draft_tomorrow_plan: bool = True


def _next_day_iso(local_date: str) -> str:
    return (date.fromisoformat(local_date) + timedelta(days=1)).isoformat()


def get_debrief_snapshot(
    repo: DayPilotRepo | None = None,
    local_date: str | None = None,
    *,
    mask_career: bool = False,
) -> dict[str, Any]:
    """Return today's evening debrief snapshot (tasks, focus, checkin)."""
    r = repo or get_daypilot_repo()
    day = local_date or date.today().isoformat()
    tomorrow = _next_day_iso(day)

    all_tasks = [t for t in r.list_tasks() if t.status != "archived"]
    completed_today = [
        t
        for t in all_tasks
        if t.status == "done"
        and (t.scheduled_date == day or t.updated_at.startswith(day))
    ]
    unfinished_today = [
        t
        for t in all_tasks
        if t.status in ("todo", "in_progress") and t.scheduled_date == day
    ]

    blocks = r.list_blocks(day)
    planned_min = sum(max(0, b.end_min - b.start_min) for b in blocks)
    checkin = r.get_checkin(day)
    focus = r.get_active_focus()

    def _serialize_task(t: Any) -> dict[str, Any]:
        title = (
            "[Career-restricted task]"
            if mask_career and getattr(t, "career_restricted", False)
            else t.title
        )
        return {
            "id": t.id,
            "title": title,
            "pillar": t.pillar,
            "priority_tier": t.priority_tier,
            "status": t.status,
            "estimated_min": t.estimated_min,
            "postpone_count": t.postpone_count,
            "career_restricted": bool(t.career_restricted),
        }

    return {
        "local_date": day,
        "tomorrow_date": tomorrow,
        "completed_count": len(completed_today),
        "unfinished_count": len(unfinished_today),
        "planned_min": planned_min,
        "active_focus_label": focus.label if focus else None,
        "completed_tasks": [_serialize_task(t) for t in completed_today],
        "unfinished_tasks": [_serialize_task(t) for t in unfinished_today],
        "checkin": {
            "evening_review_done": bool(checkin.evening_review_done)
            if checkin
            else False,
            "evening_wins": checkin.evening_wins if checkin else "",
            "evening_carry_note": checkin.evening_carry_note if checkin else "",
            "main_outcome": checkin.main_outcome if checkin else "",
        },
    }


def complete_evening_debrief(
    req: EveningDebriefRequest,
    repo: DayPilotRepo | None = None,
) -> dict[str, Any]:
    """Idempotently run the 60-second evening shutdown and optionally draft tomorrow."""
    r = repo or get_daypilot_repo()
    day = req.local_date or date.today().isoformat()
    tomorrow = _next_day_iso(day)

    all_tasks = [t for t in r.list_tasks() if t.status != "archived"]
    task_map = {t.id: t for t in all_tasks}

    marked_done: list[str] = []
    for tid in req.completed_task_ids:
        existing = task_map.get(tid)
        if existing and existing.status != "done":
            r.update_task(tid, TaskUpdate(status="done"))
            marked_done.append(tid)

    # Determine which unfinished tasks to roll over to tomorrow
    done_set = set(req.completed_task_ids)
    unfinished_today = [
        t
        for t in all_tasks
        if t.status in ("todo", "in_progress")
        and t.scheduled_date == day
        and t.id not in done_set
    ]

    if req.rollover_task_ids is not None:
        target_ids = set(req.rollover_task_ids)
        to_roll = [t for t in unfinished_today if t.id in target_ids]
    elif req.rollover_all_unfinished:
        to_roll = unfinished_today
    else:
        to_roll = []

    rolled_over: list[dict[str, str]] = []
    for t in to_roll:
        # Idempotent guard: only roll tasks still on `day`
        if t.scheduled_date != tomorrow:
            r.update_task(
                t.id,
                TaskUpdate(
                    scheduled_date=tomorrow,
                    status="todo",
                    delay_reason="Evening debrief rollover",
                ),
            )
            rolled_over.append({"id": t.id, "title": t.title})

    # Upsert evening check-in (preserves existing morning direction fields)
    existing_checkin = r.get_checkin(day)
    checkin = r.upsert_checkin(
        DailyCheckin(
            local_date=day,
            main_outcome=existing_checkin.main_outcome if existing_checkin else "",
            why=existing_checkin.why if existing_checkin else "",
            definition_of_done=existing_checkin.definition_of_done
            if existing_checkin
            else "",
            likely_obstacle=existing_checkin.likely_obstacle
            if existing_checkin
            else "",
            if_then_plan=existing_checkin.if_then_plan if existing_checkin else "",
            office_shutdown_done=True,
            evening_review_done=True,
            evening_wins=(
                req.evening_wins.strip()
                if req.evening_wins.strip()
                else (existing_checkin.evening_wins if existing_checkin else "")
            ),
            evening_carry_note=(
                req.evening_carry_note.strip()
                if req.evening_carry_note.strip()
                else (existing_checkin.evening_carry_note if existing_checkin else "")
            ),
        )
    )

    tomorrow_action: dict[str, Any] | None = None
    if req.draft_tomorrow_plan:
        from ultron.daypilot.brain_bridge import daypilot_tool_dispatch

        draft = daypilot_tool_dispatch(
            "daypilot_prepare_best_day",
            {"date_ref": tomorrow},
            egress="local",
            repo=r,
        )
        if draft.get("action_id"):
            tomorrow_action = {
                "action_id": draft["action_id"],
                "action_type": draft.get("kind", "day_plan"),
                "title": f"Tomorrow's Best Day ({tomorrow})",
                "summary": draft.get("summary", ""),
            }

    parts = [f"Evening review saved for {day}."]
    if marked_done:
        parts.append(f"Marked {len(marked_done)} task(s) done.")
    if rolled_over:
        parts.append(f"Rolled {len(rolled_over)} unfinished task(s) to {tomorrow}.")
    if tomorrow_action:
        parts.append("Tomorrow's best day plan is ready to apply.")

    return {
        "ok": True,
        "local_date": day,
        "tomorrow_date": tomorrow,
        "marked_done_ids": marked_done,
        "rolled_over": rolled_over,
        "checkin": checkin.model_dump(),
        "tomorrow_action": tomorrow_action,
        "summary": " ".join(parts),
    }
