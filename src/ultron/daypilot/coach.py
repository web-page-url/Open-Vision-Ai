"""100% deterministic offline Coach & Weekly Auto-Planner for DayPilot.

Pure domain module: zero SQLite, FastAPI, or LLM dependencies.
Supports all 7 Open-Ultron personas (J.A.R.V.I.S., Ultron, F.R.I.D.A.Y.,
E.D.I.T.H., Jocasta, Karen, Vision) and reads user-edited ``settings.timetable``.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

from ultron.daypilot.indicators import compute_friction_radar
from ultron.daypilot.models import PendingAction, Task, TimetableTemplateBlock
from ultron.daypilot.schedule import DEFAULT_WEEKDAY_TIMETABLE, local_today_str
from ultron.daypilot.sleep import parse_hhmm

PERSONA_TONES: dict[str, dict[str, str]] = {
    "jarvis": {
        "name": "J.A.R.V.I.S.",
        "role": "Calm Strategist & Daily Rhythm",
        "prefix": "Steady pace.",
    },
    "ultron": {
        "name": "Ultron",
        "role": "Accountability & Friction Enforcer",
        "prefix": "Cut the friction.",
    },
    "friday": {
        "name": "F.R.I.D.A.Y.",
        "role": "Channel A (AI & Tech) Producer",
        "prefix": "Ship one concrete beat.",
    },
    "edith": {
        "name": "E.D.I.T.H.",
        "role": "Channel B (Entertainment) Producer",
        "prefix": "Protect visual craft.",
    },
    "jocasta": {
        "name": "Jocasta",
        "role": "Privacy & Career-Boundary Guardian",
        "prefix": "Boundaries verified.",
    },
    "karen": {
        "name": "Karen",
        "role": "Gentle Recovery & Commitments",
        "prefix": "One small step is plenty.",
    },
    "vision": {
        "name": "Vision",
        "role": "Insights & Weekly Planner Analyst",
        "prefix": "Looking at the pattern clearly:",
    },
}


def rank_next_action(
    tasks: list[Task],
    *,
    heavy_workday: bool = False,
) -> tuple[Task | None, str]:
    """Deterministically rank the single best next task with a clear reason."""
    open_tasks = [t for t in tasks if t.status in ("todo", "in_progress", "postponed")]
    if not open_tasks:
        return (
            None,
            "Your Today queue is clear. Take a recovery break or capture 1 priority.",
        )

    def _score(t: Task) -> tuple[int, int, int, int]:
        frog_score = (
            3
            if (t.is_frog or t.priority_tier == "frog")
            else (2 if t.priority_tier == "core" else 1)
        )
        if heavy_workday:
            energy_fit = (
                3
                if t.energy_required == "low"
                else (2 if t.energy_required == "medium" else 1)
            )
            return (energy_fit, frog_score, -t.estimated_min, t.postpone_count)
        return (
            frog_score,
            t.postpone_count,
            -t.estimated_min,
            1 if t.status == "in_progress" else 0,
        )

    best = max(open_tasks, key=_score)
    reasons: list[str] = []
    if best.is_frog or best.priority_tier == "frog":
        reasons.append("your #1 Frog priority")
    elif best.priority_tier == "core":
        reasons.append("a Top-3 Core priority")
    if heavy_workday and best.energy_required == "low":
        reasons.append("low-energy fit for Heavy Workday mode")
    if best.postpone_count >= 2:
        reasons.append(f"postponed {best.postpone_count}× (start with 10m)")
    reason_str = ", ".join(reasons) if reasons else f"quick {best.estimated_min}m win"
    return best, f"Recommended next: '{best.title}' ({reason_str})."


def build_weekly_plan_blocks(
    *,
    start_date: str,
    heavy_workday: bool = False,
    timetable: list[TimetableTemplateBlock] | None = None,
) -> list[dict[str, Any]]:
    """Generate a 7-day time-block proposal using user's timetable + ~25% buffer."""
    start = date.fromisoformat(start_date)
    weekday_source: list[dict[str, Any]] = (
        [b.model_dump() for b in timetable]
        if timetable
        else DEFAULT_WEEKDAY_TIMETABLE
    )
    blocks: list[dict[str, Any]] = []
    for offset in range(7):
        day = start + timedelta(days=offset)
        day_str = day.isoformat()
        is_weekend = day.weekday() >= 5
        if not is_weekend:
            for tpl in weekday_source:
                if (
                    heavy_workday
                    and tpl["category"] == "youtube"
                    and tpl["start_hhmm"] == "07:15"
                ):
                    continue
                blocks.append(
                    {
                        "local_date": day_str,
                        "start_min": parse_hhmm(tpl["start_hhmm"]),
                        "end_min": parse_hhmm(tpl["end_hhmm"]),
                        "category": tpl["category"],
                        "title": tpl["title"],
                        "protected": bool(tpl.get("protected", False)),
                    }
                )
        else:
            weekend_tpl = [
                ("06:30", "07:00", "anchor", "Exercise & Mobility (30m)", True),
                (
                    "09:30",
                    "11:30",
                    "youtube",
                    "Weekend Creator Batching (Channel A / B)",
                    False,
                ),
                ("13:00", "14:00", "anchor", "Protected Lunch", True),
                (
                    "16:00",
                    "17:00",
                    "buffer",
                    "Weekly Review & Buffer (25% Slack)",
                    False,
                ),
                ("20:15", "21:00", "anchor", "Protected Dinner", True),
            ]
            for s_hhmm, e_hhmm, cat, title, prot in weekend_tpl:
                blocks.append(
                    {
                        "local_date": day_str,
                        "start_min": parse_hhmm(s_hhmm),
                        "end_min": parse_hhmm(e_hhmm),
                        "category": cat,
                        "title": title,
                        "protected": prot,
                    }
                )
    return blocks


def _record_chat(repo: Any, persona: str, user_msg: str, reply_msg: str) -> None:
    if not hasattr(repo, "add_chat_message"):
        return
    if user_msg:
        repo.add_chat_message(persona=persona, role="user", content=user_msg)
    repo.add_chat_message(persona=persona, role="assistant", content=reply_msg)


def run_offline_coach(
    repo: Any,
    *,
    prompt: str = "",
    playbook: str | None = None,
    persona: str = "jarvis",
) -> dict[str, Any]:
    """Run deterministic offline coaching and return approval-gated PendingActions."""
    settings = repo.get_settings()
    today = local_today_str(settings.timezone)
    all_tasks = repo.list_tasks()
    today_tasks = [t for t in all_tasks if t.scheduled_date == today]
    tone = PERSONA_TONES.get(persona, PERSONA_TONES["jarvis"])
    lower = prompt.strip().lower()
    user_log = prompt.strip() or (f"[Playbook: {playbook}]" if playbook else "")

    actions: list[PendingAction] = []
    next_task, next_reason = rank_next_action(
        today_tasks, heavy_workday=settings.heavy_workday_mode
    )

    def _finish(msg: str) -> dict[str, Any]:
        _record_chat(repo, persona, user_log, msg)
        return {
            "persona": tone["name"],
            "message": msg,
            "next_action": next_task.model_dump() if next_task else None,
            "actions": [a.model_dump() for a in actions],
        }

    # 1. Privacy Audit (Jocasta playbook)
    if playbook == "privacy_audit" or (
        persona == "jocasta" and not playbook and not prompt.strip()
    ):
        office_cnt = sum(
            1 for t in all_tasks if t.pillar == "office" or t.career_restricted
        )
        cloud_label = "ON" if settings.allow_cloud_career_context else "OFF (locked)"
        msg = (
            f"{tone['prefix']} AI mode is '{settings.ai_mode}', "
            f"cloud career context is {cloud_label}. "
            f"{office_cnt} career-restricted task(s) are shielded from cloud LLMs."
        )
        return _finish(msg)

    # 2. 10-Minute Restart Protocol
    if playbook == "restart_10m" or any(
        kw in lower for kw in ("stuck", "procrastinat", "restart", "10 min", "10-min")
    ):
        friction = compute_friction_radar(all_tasks)
        target_title = (
            friction[0].title
            if friction
            else (next_task.title if next_task else "Smallest visible micro-step")
        )
        target_id = (
            friction[0].task_id
            if friction
            else (next_task.id if next_task else None)
        )
        act = repo.create_pending_action(
            "start_focus",
            f"Start 10-Minute Restart on '{target_title}'",
            {
                "task_id": target_id,
                "label": f"10m Restart: {target_title}",
                "target_min": 10,
            },
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} 10-Minute Restart Protocol: ignore finishing the whole "
            f"thing. Open '{target_title}' and do 10 ugly minutes. Approve to begin."
        )

    # 3. Weekly Auto-Planner
    if playbook == "weekly_plan" or "weekly plan" in lower or "plan my week" in lower:
        planned = build_weekly_plan_blocks(
            start_date=today,
            heavy_workday=settings.heavy_workday_mode,
            timetable=settings.timetable,
        )
        act = repo.create_pending_action(
            "apply_weekly_blocks",
            f"Apply 7-day balanced schedule ({len(planned)} blocks, overlaps skipped)",
            {"blocks": planned},
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} Built a 7-day plan starting {today} from your timetable "
            "with protected anchors and ~25% buffer. Approve to apply."
        )

    # 4. Heavy Workday / Light Evening Mode
    if playbook == "heavy_workday" or any(
        kw in lower for kw in ("heavy workday", "tired", "exhausted", "light evening")
    ):
        act = repo.create_pending_action(
            "toggle_heavy_workday",
            "Enable Heavy Workday / Light Evening Mode (cap creator ceiling to 90m)",
            {"enabled": True},
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} Protecting your {settings.bedtime_hhmm} bedtime comes "
            "first. Approve to enable Light Evening Mode (90m creator ceiling)."
        )

    # 5. Friction Radar
    if playbook == "friction_radar" or "friction" in lower:
        friction = compute_friction_radar(all_tasks)
        if not friction:
            return _finish(
                f"{tone['prefix']} Zero high-friction tasks (postponed 2+ times) now."
            )
        top = friction[0]
        act = repo.create_pending_action(
            "start_focus",
            f"Unblock '{top.title}' with a 10m micro-sprint",
            {
                "task_id": top.task_id,
                "label": f"Unblock: {top.title}",
                "target_min": 10,
            },
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} Friction Radar flagged {len(friction)} task(s). "
            f"Top friction: '{top.title}' (postponed {top.postpone_count}×). "
            "Shrink it to a 10-minute micro-sprint."
        )

    # 6. Natural-language focus timer request
    m_focus = re.search(r"(?:start|focus).*?(\d{1,3})\s*(?:m|min)", lower)
    if m_focus:
        mins = max(2, min(120, int(m_focus.group(1))))
        label = next_task.title if next_task else "Deep Focus"
        act = repo.create_pending_action(
            "start_focus",
            f"Start {mins}m focus timer on '{label}'",
            {
                "task_id": next_task.id if next_task else None,
                "label": label,
                "target_min": mins,
            },
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} Ready to lock in {mins}m on '{label}'. Approve to start."
        )

    # 7. Natural-language task capture ("add task ...")
    m_task = re.match(
        r"^(?:add|create|capture)\s+(?:task\s+)?(.+)$", prompt.strip(), re.I
    )
    if m_task:
        title = m_task.group(1).strip()
        pillar = (
            "youtube"
            if any(k in lower for k in ("youtube", "short", "video", "script"))
            else (
                "office"
                if any(k in lower for k in ("office", "deliverable", "meeting"))
                else "life"
            )
        )
        act = repo.create_pending_action(
            "create_task",
            f"Add '{title}' to Today ({pillar})",
            {
                "title": title,
                "pillar": pillar,
                "scheduled_date": today,
                "estimated_min": 25,
            },
        )
        actions.append(act)
        return _finish(
            f"{tone['prefix']} Prepared quick capture for '{title}'. Approve to add."
        )

    # 8. Default: Next Action Ranker
    if next_task:
        act = repo.create_pending_action(
            "start_focus",
            f"Start focus on '{next_task.title}'",
            {
                "task_id": next_task.id,
                "label": next_task.title,
                "target_min": min(45, max(10, next_task.estimated_min)),
            },
        )
        actions.append(act)
    return _finish(f"{tone['prefix']} {next_reason}")
