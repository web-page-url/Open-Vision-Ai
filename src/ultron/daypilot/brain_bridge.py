"""Fail-closed bridge between DayPilot and Open-Ultron's ``ultron_brain.py``.

Provides:
- Local Ollama & Cloud context injection via ``build_daypilot_context_for_brain``
  (strictly obeying ``dp_settings.ai_mode`` and fail-closed ``egress="cloud"``).
- OpenAI-compatible tool schemas (``DAYPILOT_TOOLS``) and ``daypilot_tool_dispatch``
  for ``daypilot_today_summary``, ``daypilot_youtube_status``,
  ``daypilot_insights_summary``, and ``daypilot_propose_action``.
- Deterministic voice intent shortcuts for local/offline quick actions.
"""

from __future__ import annotations

import json
import re
from datetime import date, timedelta
from typing import Any

from ultron.daypilot.coach import rank_next_action
from ultron.daypilot.indicators import compute_friction_radar, compute_indicators
from ultron.daypilot.privacy import Egress, is_career_record, sanitize_for_ai
from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo
from ultron.daypilot.schedule import local_today_str
from ultron.daypilot.sleep import evaluate_sleep

_DP_QUERY_RE = re.compile(
    r"\b("
    r"daypilot|day pilot|today'?s tasks|top ?3|my frog|focus timer|"
    r"youtube pipeline|channel a|channel b|heavy workday|light evening|"
    r"10[- ]?min(?:ute)? restart|weekly plan|commitments|sleep target|"
    r"friction radar|what should i work on|plan my day|perfect day|"
    r"what did i do yesterday|plan tomorrow|schedule tomorrow|"
    r"my calendar|free slots|reschedule my"
    r")\b",
    re.I,
)

DAYPILOT_TOOL_NAMES = frozenset(
    {
        "daypilot_today_summary",
        "daypilot_day_snapshot",
        "daypilot_calendar_range",
        "daypilot_goals_and_habits",
        "daypilot_youtube_status",
        "daypilot_insights_summary",
        "daypilot_propose_action",
        "daypilot_propose_day_plan",
    }
)

DAYPILOT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "daypilot_today_summary",
            "description": (
                "Read today's privacy-filtered DayPilot tasks, commitments, "
                "sleep window, active focus timer, and friction radar."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_youtube_status",
            "description": (
                "Read Channel A (AI & Tech) and Channel B (Entertainment) "
                "YouTube Studio projects, stages, and WIP counts."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_insights_summary",
            "description": (
                "Read DayPilot's 5 separate non-gamified indicators "
                "(Execution, Focus, Consistency, Balance, Recovery) and "
                "Friction Radar (career-excluded on cloud)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "days": {
                        "type": "integer",
                        "description": "Lookback window in days (7-90, default 28).",
                    }
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_day_snapshot",
            "description": (
                "Read privacy-filtered DayPilot snapshot for 'yesterday', 'today', "
                "'tomorrow', or YYYY-MM-DD (blocks, free slots, tasks, focus)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "date_ref": {
                        "type": "string",
                        "description": "yesterday, today, tomorrow, or YYYY-MM-DD.",
                    }
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_calendar_range",
            "description": (
                "Read privacy-filtered DayPilot calendar blocks, tasks, commitments, "
                "YouTube deadlines, and free slots across a date range."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "start_date": {"type": "string", "description": "YYYY-MM-DD"},
                    "end_date": {"type": "string", "description": "YYYY-MM-DD"},
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_goals_and_habits",
            "description": (
                "Read active DayPilot goals, milestones, learning items, and habits."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_propose_day_plan",
            "description": (
                "Propose an atomic, previewable Perfect Day plan (time blocks + tasks) "
                "for a given date. Requires user approval before applying."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "local_date": {"type": "string", "description": "YYYY-MM-DD"},
                    "rationale": {"type": "string"},
                    "blocks": {"type": "array", "items": {"type": "object"}},
                    "new_tasks": {"type": "array", "items": {"type": "object"}},
                    "task_updates": {"type": "array", "items": {"type": "object"}},
                },
                "required": ["local_date"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_propose_action",
            "description": (
                "Propose an approval-gated DayPilot action (never mutates "
                "silently). Supported kinds: start_focus, create_task, "
                "toggle_heavy_workday, create_block, log_energy, "
                "push_youtube_stage."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string"},
                    "summary": {"type": "string"},
                    "payload": {"type": "object"},
                },
                "required": ["kind", "summary"],
            },
        },
    },
]


def is_daypilot_query(text: str) -> bool:
    """Return True if the user's utterance relates to DayPilot productivity state."""
    return bool(_DP_QUERY_RE.search(text or ""))


def detect_deterministic_voice_shortcut(
    text: str,
    *,
    repo: DayPilotRepo | None = None,
) -> dict[str, Any] | None:
    """Detect high-confidence voice shortcuts without requiring LLM tool calling.

    Always returns an approval-gated PendingAction (never mutates silently).
    """
    lower = (text or "").strip().lower()
    if not lower:
        return None
    r = repo or get_daypilot_repo()
    settings = r.get_settings()
    today = local_today_str(settings.timezone)

    m_focus = re.search(
        r"\b(?:start|begin|launch)\s+(?:a\s+)?(\d{1,3})[- ]?(?:m|min|minute)s?\s+focus",
        lower,
    )
    if m_focus:
        mins = max(2, min(120, int(m_focus.group(1))))
        today_tasks = [t for t in r.list_tasks() if t.scheduled_date == today]
        nxt, _ = rank_next_action(
            today_tasks, heavy_workday=settings.heavy_workday_mode
        )
        label = nxt.title if nxt else "Deep Focus"
        act = r.create_pending_action(
            "start_focus",
            f"Start {mins}-minute focus timer on '{label}'",
            {
                "task_id": nxt.id if nxt else None,
                "label": label,
                "target_min": mins,
            },
        )
        return {
            "action_id": act.action_id,
            "kind": act.kind,
            "summary": act.summary,
            "action": act.model_dump(),
            "spoken": (
                f"Ready to start a {mins}-minute focus timer on {label}. "
                "Say yes to confirm."
            ),
        }

    if any(
        kw in lower
        for kw in ("10-minute restart", "10 minute restart", "ten minute restart")
    ):
        friction = compute_friction_radar(r.list_tasks())
        target_title = friction[0].title if friction else "Smallest micro-step"
        target_id = friction[0].task_id if friction else None
        act = r.create_pending_action(
            "start_focus",
            f"Start 10-Minute Restart on '{target_title}'",
            {
                "task_id": target_id,
                "label": f"10m Restart: {target_title}",
                "target_min": 10,
            },
        )
        return {
            "action_id": act.action_id,
            "kind": act.kind,
            "summary": act.summary,
            "action": act.model_dump(),
            "spoken": (
                f"Prepared a 10-minute restart sprint for {target_title}. "
                "Say yes to begin."
            ),
        }

    if "heavy workday mode" in lower or "light evening mode" in lower:
        act = r.create_pending_action(
            "toggle_heavy_workday",
            "Enable Heavy Workday / Light Evening Mode (cap creator ceiling to 90m)",
            {"enabled": True},
        )
        return {
            "action_id": act.action_id,
            "kind": act.kind,
            "summary": act.summary,
            "action": act.model_dump(),
            "spoken": (
                "Ready to enable Light Evening Mode and cap creator work at 90 "
                "minutes to protect your bedtime. Say yes to apply."
            ),
        }

    return None


def build_daypilot_context_for_brain(
    *,
    egress: Egress = "cloud",
    repo: DayPilotRepo | None = None,
) -> str | None:
    """Build a compact, privacy-filtered DayPilot context block for ``ultron_brain``.

    Fail-closed: returns ``None`` if ``ai_mode == 'offline'`` or if
    ``ai_mode == 'local'`` with ``egress == 'cloud'``. Structurally strips all
    ``office`` and ``career_restricted`` tasks, focus labels, and friction items
    on cloud egress unless explicitly opted in.
    """
    r = repo or get_daypilot_repo()
    settings = r.get_settings()
    today = local_today_str(settings.timezone)
    all_tasks = r.list_tasks()
    tasks_by_id = {t.id: t for t in all_tasks}
    today_tasks = [
        t for t in all_tasks if t.scheduled_date == today and t.status != "archived"
    ]
    focus = r.get_active_focus()
    focus_dict: dict[str, Any] | None = None
    if focus is not None:
        linked = tasks_by_id.get(focus.task_id) if focus.task_id else None
        focus_career = bool(linked and is_career_record(linked))
        focus_dict = {
            "label": focus.label,
            "status": focus.status,
            "remaining_sec": focus.remaining_sec,
            "pillar": linked.pillar if linked else "life",
            "career_restricted": focus_career,
        }

    sleep_ev = evaluate_sleep(
        settings.bedtime_hhmm, settings.wake_hhmm, settings.sleep_target_min
    )

    raw_payload: dict[str, Any] = {
        "local_date": today,
        "sleep": sleep_ev.model_dump(),
        "heavy_workday_mode": settings.heavy_workday_mode,
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "pillar": t.pillar,
                "career_restricted": t.career_restricted,
                "priority_tier": t.priority_tier,
                "is_frog": t.is_frog,
                "status": t.status,
                "estimated_min": t.estimated_min,
                "postpone_count": t.postpone_count,
            }
            for t in today_tasks
        ],
        "commitments": [
            {"title": c.title, "category": c.category, "due_date": c.due_date}
            for c in r.list_commitments()
            if c.status == "pending"
        ][:6],
        "youtube_active": [
            {"title": v.title, "channel_id": v.channel_id, "stage": v.stage}
            for v in r.list_videos()
            if v.stage not in ("idea", "published")
        ][:6],
        "focus": focus_dict,
        "friction": [
            {
                "title": f.title,
                "pillar": f.pillar,
                "career_restricted": f.career_restricted,
                "postpone_count": f.postpone_count,
            }
            for f in compute_friction_radar(all_tasks)
        ][:5],
    }

    safe = sanitize_for_ai(
        raw_payload,
        ai_mode=settings.ai_mode,
        egress=egress,
        allow_cloud_career_context=settings.allow_cloud_career_context,
    )
    if safe is None:
        return None
    return "DayPilot live state (privacy-filtered):\n" + json.dumps(
        safe, ensure_ascii=False
    )


def daypilot_tool_dispatch(
    name: str,
    args: dict[str, Any],
    *,
    egress: Egress = "cloud",
    repo: DayPilotRepo | None = None,
) -> dict[str, Any]:
    """Execute a DayPilot read or approval-gated propose tool safely."""
    r = repo or get_daypilot_repo()
    settings = r.get_settings()

    if name == "daypilot_today_summary":
        ctx = build_daypilot_context_for_brain(egress=egress, repo=r)
        if ctx is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return {"context": ctx}

    if name == "daypilot_day_snapshot":
        from ultron.daypilot.ai_context import build_day_snapshot_for_ai

        snap = build_day_snapshot_for_ai(
            r, str(args.get("date_ref") or "today"), egress=egress
        )
        if snap is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return snap

    if name == "daypilot_calendar_range":
        from ultron.daypilot.calendar_engine import build_calendar_range

        today_str = local_today_str(settings.timezone)
        s_date = str(args.get("start_date") or today_str)
        e_date = str(
            args.get("end_date")
            or (date.fromisoformat(s_date) + timedelta(days=6)).isoformat()
        )
        raw = build_calendar_range(
            start_date=s_date,
            end_date=e_date,
            blocks=r.list_blocks_range(s_date, e_date),
            tasks=r.list_tasks(),
            commitments=r.list_commitments(),
            videos=r.list_videos(),
            goals=r.list_goals(),
        )
        safe = sanitize_for_ai(
            raw,
            ai_mode=settings.ai_mode,
            egress=egress,
            allow_cloud_career_context=settings.allow_cloud_career_context,
        )
        if safe is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return safe

    if name == "daypilot_goals_and_habits":
        raw = {
            "goals": [g.model_dump() for g in r.list_goals()],
            "habits": [h.model_dump() for h in r.list_habits()],
            "learning": [item.model_dump() for item in r.list_learning()],
        }
        safe = sanitize_for_ai(
            raw,
            ai_mode=settings.ai_mode,
            egress=egress,
            allow_cloud_career_context=settings.allow_cloud_career_context,
        )
        if safe is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return safe

    if name == "daypilot_propose_day_plan":
        from ultron.daypilot.ai_context import (
            extract_and_repair_day_plan,
            resolve_date_ref,
        )

        if settings.ai_mode == "offline" or (
            settings.ai_mode == "local" and egress == "cloud"
        ):
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        target_date = resolve_date_ref(
            str(args.get("local_date") or "today"), settings.timezone
        )
        plan = extract_and_repair_day_plan(
            args,
            default_date=target_date,
            existing_blocks=r.list_blocks(local_date=target_date),
        )
        if plan is None:
            return {"error": "No valid blocks or tasks found in proposed day plan."}
        summary = (
            f"Day Plan for {plan.local_date}: "
            f"{len(plan.blocks)} block(s), {len(plan.new_tasks)} task(s)"
        )
        act = r.create_pending_action("day_plan", summary, plan.model_dump())
        return {
            "requires_approval": True,
            "action_id": act.action_id,
            "kind": "day_plan",
            "summary": act.summary,
            "status": act.status,
            "action": act.model_dump(),
        }

    if name == "daypilot_youtube_status":
        raw = {
            "channels": [c.model_dump() for c in r.list_channels()],
            "projects": [v.model_dump() for v in r.list_videos()],
        }
        safe = sanitize_for_ai(
            raw,
            ai_mode=settings.ai_mode,
            egress=egress,
            allow_cloud_career_context=settings.allow_cloud_career_context,
        )
        if safe is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return safe

    if name == "daypilot_insights_summary":
        days = max(7, min(90, int(args.get("days", 28))))
        today_str = local_today_str(settings.timezone)
        from_str = (
            date.fromisoformat(today_str) - timedelta(days=days - 1)
        ).isoformat()
        strip_career = egress == "cloud" and not settings.allow_cloud_career_context
        all_tasks = r.list_tasks()
        indicators = compute_indicators(
            tasks=all_tasks,
            blocks=r.list_blocks(),
            focus_sessions=r.list_focus_sessions(),
            habits=r.list_habits(),
            habit_logs=r.list_habit_logs(),
            energy_logs=r.list_energy_logs(),
            date_from=from_str,
            date_to=today_str,
            tz_name=settings.timezone,
            exclude_career=strip_career,
        )
        friction = compute_friction_radar(all_tasks, exclude_career=strip_career)
        raw = {
            "date_from": from_str,
            "date_to": today_str,
            "indicators": [m.model_dump() for m in indicators],
            "friction": [f.model_dump() for f in friction],
        }
        safe = sanitize_for_ai(
            raw,
            ai_mode=settings.ai_mode,
            egress=egress,
            allow_cloud_career_context=settings.allow_cloud_career_context,
        )
        if safe is None:
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        return safe

    if name == "daypilot_propose_action":
        if settings.ai_mode == "offline" or (
            settings.ai_mode == "local" and egress == "cloud"
        ):
            return {
                "blocked": True,
                "reason": f"DayPilot AI mode is '{settings.ai_mode}'.",
            }
        kind = str(args.get("kind", "start_focus"))
        summary = str(args.get("summary", "Proposed DayPilot action"))
        payload = args.get("payload") if isinstance(args.get("payload"), dict) else {}
        if kind == "start_focus" and "label" not in payload:
            today = local_today_str(settings.timezone)
            nxt, _ = rank_next_action(
                [t for t in r.list_tasks() if t.scheduled_date == today],
                heavy_workday=settings.heavy_workday_mode,
            )
            payload = {
                "task_id": nxt.id if nxt else None,
                "label": nxt.title if nxt else "Deep Focus",
                "target_min": int(payload.get("target_min", 25)),
            }
        act = r.create_pending_action(kind, summary, payload)
        return {
            "requires_approval": True,
            "action_id": act.action_id,
            "summary": act.summary,
            "status": act.status,
            "action": act.model_dump(),
        }

    return {"error": f"Unknown DayPilot tool: {name}"}
