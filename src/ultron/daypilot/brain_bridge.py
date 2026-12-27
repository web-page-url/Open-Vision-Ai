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

import difflib
import json
import re
import threading
import time
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from ultron.daypilot.coach import rank_next_action
from ultron.daypilot.indicators import compute_friction_radar, compute_indicators
from ultron.daypilot.models import (
    FocusActionRequest,
    FocusStartRequest,
    TaskUpdate,
    TimeBlockUpdate,
)
from ultron.daypilot.privacy import Egress, is_career_record, sanitize_for_ai
from ultron.daypilot.repo import DayPilotRepo, OverlapError, get_daypilot_repo
from ultron.daypilot.schedule import local_today_str
from ultron.daypilot.sleep import evaluate_sleep, parse_hhmm

_UNDO_LOCK = threading.Lock()
_UNDO_STACK: list[dict[str, Any]] = []
UNDO_TTL_SECONDS = 300.0


def record_voice_undo(entry: dict[str, Any]) -> None:
    """Push a reversible voice mutation onto the 5-minute undo stack."""
    now = time.time()
    with _UNDO_LOCK:
        _UNDO_STACK[:] = [
            item
            for item in _UNDO_STACK
            if now - float(item.get("ts", 0)) <= UNDO_TTL_SECONDS
        ]
        _UNDO_STACK.append({**entry, "ts": now})
        if len(_UNDO_STACK) > 25:
            del _UNDO_STACK[:-25]


def apply_last_voice_undo(*, repo: DayPilotRepo | None = None) -> dict[str, Any]:
    """Revert the most recent reversible DayPilot voice mutation within 5 minutes."""
    now = time.time()
    with _UNDO_LOCK:
        _UNDO_STACK[:] = [
            item
            for item in _UNDO_STACK
            if now - float(item.get("ts", 0)) <= UNDO_TTL_SECONDS
        ]
        if not _UNDO_STACK:
            return {"undone": False, "reason": "Nothing recent to undo."}
        entry = _UNDO_STACK.pop()

    r = repo or get_daypilot_repo()
    kind = entry.get("kind")
    if kind == "task_status":
        updated = r.update_task(
            entry["task_id"], TaskUpdate(status=entry["prev_status"])
        )
        return {
            "undone": True,
            "kind": kind,
            "summary": f"Restored '{updated.title}' back to {updated.status}.",
        }
    if kind == "block_time":
        updated = r.update_block(
            entry["block_id"],
            TimeBlockUpdate(
                start_min=int(entry["prev_start_min"]),
                end_min=int(entry["prev_end_min"]),
            ),
        )
        return {
            "undone": True,
            "kind": kind,
            "summary": (
                f"Restored '{updated.title}' back to "
                f"{_fmt_hhmm(updated.start_min)}-{_fmt_hhmm(updated.end_min)}."
            ),
        }
    if kind == "created_block":
        r.delete_block(str(entry["block_id"]))
        return {
            "undone": True,
            "kind": kind,
            "summary": f"Removed newly added block '{entry.get('title', '')}'.",
        }
    if kind == "created_task":
        r.delete_task(str(entry["task_id"]))
        return {
            "undone": True,
            "kind": kind,
            "summary": f"Removed newly added task '{entry.get('title', '')}'.",
        }
    return {"undone": False, "reason": f"Unsupported undo kind: {kind}"}


def _fmt_hhmm(minutes: int) -> str:
    h, m = divmod(max(0, min(1440, int(minutes))), 60)
    return f"{h:02d}:{m:02d}"


def _find_free_slots(
    blocks: list[Any], *, min_duration_min: int = 30
) -> list[tuple[int, int]]:
    """Return available (start_min, end_min) gaps between 06:00 and 23:30."""
    day_start, day_end = 6 * 60, 23 * 60 + 30
    ordered = sorted(blocks, key=lambda b: (b.start_min, b.end_min))
    cursor = day_start
    slots: list[tuple[int, int]] = []
    for b in ordered:
        if b.end_min <= cursor:
            continue
        if b.start_min - cursor >= min_duration_min:
            slots.append((cursor, b.start_min))
        cursor = max(cursor, b.end_min)
    if day_end - cursor >= min_duration_min:
        slots.append((cursor, day_end))
    return slots


def _now_minutes(tz_name: str) -> int:
    try:
        now = datetime.now(ZoneInfo(tz_name))
    except Exception:
        now = datetime.now()
    return now.hour * 60 + now.minute

_DP_QUERY_RE = re.compile(
    r"\b("
    r"daypilot|day pilot|today'?s tasks|top ?3|my frog|focus timer|"
    r"youtube pipeline|channel a|channel b|heavy workday|light evening|"
    r"10[- ]?min(?:ute)? restart|weekly plan|commitments|sleep target|"
    r"friction radar|what should i work on|plan my day|perfect day|"
    r"prepare my best day|plan my best day|build my best day|best day|"
    r"what did i do yesterday|plan tomorrow|schedule tomorrow|"
    r"my calendar|in my calendar|on my calendar|my schedule|on my schedule|"
    r"free slots|free time|am i free|reschedule my|"
    r"add to my calendar|put on my calendar|schedule a |add a task|"
    r"add a commitment|add a goal|add a habit|youtube idea"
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
        "daypilot_focus_control",
        "daypilot_quick_reschedule",
        "daypilot_complete_task",
        "daypilot_prepare_best_day",
        "daypilot_add_item",
        "daypilot_remove_item",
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
    {
        "type": "function",
        "function": {
            "name": "daypilot_focus_control",
            "description": (
                "Control the active DayPilot focus timer immediately: "
                "start, pause, resume, complete, or cancel."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["start", "pause", "resume", "complete", "cancel"],
                    },
                    "duration_min": {"type": "integer"},
                    "label": {"type": "string"},
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_quick_reschedule",
            "description": (
                "Shift or move a DayPilot time block today by shift_minutes or to "
                "new_start_hhmm (HH:MM). Checks overlaps and supports 5-minute undo."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "block_id_or_title": {"type": "string"},
                    "shift_minutes": {"type": "integer"},
                    "new_start_hhmm": {"type": "string"},
                },
                "required": ["block_id_or_title"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_complete_task",
            "description": (
                "Mark an unambiguous open DayPilot task as done by ID or title. "
                "Rejects ambiguous matches and supports 5-minute undo."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "task_id_or_title": {"type": "string"},
                },
                "required": ["task_id_or_title"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_prepare_best_day",
            "description": (
                "Generate a conflict-free 'Best Day' schedule for today, tomorrow, "
                "or a specific date around existing blocks, tasks, and sleep window. "
                "Returns an approval-gated plan ready to apply when the user says yes."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "date_ref": {
                        "type": "string",
                        "description": "today, tomorrow, weekday, or YYYY-MM-DD.",
                    },
                    "focus_goal": {
                        "type": "string",
                        "description": "Optional priority goal for the day.",
                    },
                    "heavy_workday": {"type": "boolean"},
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_add_item",
            "description": (
                "Add any item to DayPilot with natural date/time strings: "
                "calendar_block, task, commitment, goal, habit, video, or learning. "
                "Validates overlaps and creates an approval-gated PendingAction."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {
                        "type": "string",
                        "enum": [
                            "calendar_block",
                            "task",
                            "commitment",
                            "goal",
                            "habit",
                            "video",
                            "learning",
                        ],
                    },
                    "title": {"type": "string"},
                    "date": {
                        "type": "string",
                        "description": "today, tomorrow, weekday, or YYYY-MM-DD.",
                    },
                    "start_time": {
                        "type": "string",
                        "description": "e.g. '6 PM', '14:30', 'morning'.",
                    },
                    "end_time": {
                        "type": "string",
                        "description": "e.g. '7 PM', '15:30'.",
                    },
                    "duration_min": {"type": "integer"},
                    "pillar": {"type": "string", "enum": ["life", "youtube", "office"]},
                    "category": {
                        "type": "string",
                        "enum": [
                            "life",
                            "youtube",
                            "office",
                            "commitment",
                            "anchor",
                            "buffer",
                        ],
                    },
                    "priority": {
                        "type": "string",
                        "enum": ["frog", "core", "normal", "backlog"],
                    },
                    "notes": {"type": "string"},
                    "channel_id": {"type": "string"},
                },
                "required": ["target", "title"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "daypilot_remove_item",
            "description": (
                "Propose removing an unambiguous DayPilot calendar_block or task "
                "by ID or title (requires user confirmation)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "target": {"type": "string", "enum": ["calendar_block", "task"]},
                    "id_or_title": {"type": "string"},
                    "date": {"type": "string"},
                },
                "required": ["target", "id_or_title"],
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

    m_focus_act = re.search(
        r"\b(pause|resume|stop|cancel|finish|complete)\s+(?:the\s+|my\s+)?focus(?:\s+(?:timer|sprint))?\b",
        lower,
    )
    if m_focus_act:
        raw_act = m_focus_act.group(1)
        mapped = {
            "pause": "pause",
            "resume": "resume",
            "stop": "cancel",
            "cancel": "cancel",
            "finish": "complete",
            "complete": "complete",
        }[raw_act]
        active = r.get_active_focus()
        if active is None:
            return {
                "immediate": True,
                "kind": "focus_control",
                "spoken": "There is no active focus timer right now.",
            }
        updated = r.update_focus(
            FocusActionRequest(action=mapped, session_id=active.id)  # type: ignore[arg-type]
        )
        return {
            "immediate": True,
            "kind": "focus_control",
            "spoken": f"Focus timer '{updated.label}' is now {updated.status}.",
        }

    if re.search(
        r"\bwhat(?:'s|\s+is)\s+next(?:\s+(?:today|on\s+my\s+schedule|in\s+daypilot))?\b",
        lower,
    ):
        now_m = _now_minutes(settings.timezone)
        blocks = sorted(r.list_blocks(local_date=today), key=lambda b: b.start_min)
        upcoming = [b for b in blocks if b.end_min > now_m]
        active = r.get_active_focus()
        parts: list[str] = []
        if active is not None and active.status in ("running", "paused"):
            rem_min = max(1, (active.remaining_sec + 59) // 60)
            parts.append(
                f"Active focus sprint: {active.label} ({rem_min} minutes left)."
            )
        if upcoming:
            nxt_b = upcoming[0]
            parts.append(
                f"Next block: {nxt_b.title} from "
                f"{_fmt_hhmm(nxt_b.start_min)} to {_fmt_hhmm(nxt_b.end_min)}."
            )
        else:
            today_tasks = [
                t
                for t in r.list_tasks()
                if t.scheduled_date == today and t.status not in ("done", "archived")
            ]
            nxt_t, _ = rank_next_action(
                today_tasks, heavy_workday=settings.heavy_workday_mode
            )
            if nxt_t:
                parts.append(f"No more blocks today. Top open task: {nxt_t.title}.")
            else:
                parts.append("Your schedule is clear for the rest of today.")
        return {
            "immediate": True,
            "kind": "whats_next",
            "spoken": " ".join(parts),
        }

    if re.search(
        r"\bundo\s+(?:that|last)\s+daypilot(?:\s+(?:action|change|edit))?\b",
        lower,
    ):
        res = apply_last_voice_undo(repo=r)
        return {
            "immediate": True,
            "kind": "undo",
            "spoken": res.get("summary") or res.get("reason") or "Nothing to undo.",
        }

    # Deterministic Calendar Q&A ("what's in my calendar [today|tomorrow|yesterday]")
    m_cal = re.search(
        r"\bwhat(?:'s|\s+is)\s+(?:in|on)\s+my\s+(?:calendar|schedule)"
        r"(?:\s+(?:for\s+)?(today|tomorrow|yesterday))?\b",
        lower,
    )
    if m_cal:
        from ultron.daypilot.nl_time import parse_natural_date

        date_ref = m_cal.group(1) or "today"
        target_date = parse_natural_date(date_ref, settings.timezone)
        blocks = sorted(
            r.list_blocks(local_date=target_date), key=lambda b: b.start_min
        )
        open_tasks = [
            t
            for t in r.list_tasks()
            if t.scheduled_date == target_date and t.status not in ("done", "archived")
        ]
        free = _find_free_slots(blocks, min_duration_min=30)
        parts = []
        if blocks:
            blk_str = ", ".join(
                f"{b.title} ({_fmt_hhmm(b.start_min)}–{_fmt_hhmm(b.end_min)})"
                for b in blocks[:5]
            )
            parts.append(
                f"For {date_ref} ({target_date}), you have {len(blocks)} calendar "
                f"block(s): {blk_str}."
            )
        else:
            parts.append(
                f"Your calendar is completely clear for {date_ref} ({target_date})."
            )
        if open_tasks:
            parts.append(f"You also have {len(open_tasks)} open task(s).")
        if free:
            s0, e0 = free[0]
            parts.append(f"First open window: {_fmt_hhmm(s0)} to {_fmt_hhmm(e0)}.")
        return {
            "immediate": True,
            "kind": "calendar_brief",
            "spoken": " ".join(parts),
        }

    # Deterministic "Prepare my best day [for tomorrow]"
    m_best = re.search(
        r"\b(?:prepare|plan|build|create)\s+(?:my\s+)?best\s+day"
        r"(?:\s+(?:for\s+)?(today|tomorrow))?\b",
        lower,
    )
    if m_best:
        date_ref = m_best.group(1) or "today"
        plan_res = daypilot_tool_dispatch(
            "daypilot_prepare_best_day",
            {"date_ref": date_ref},
            egress="local",
            repo=r,
        )
        if plan_res.get("action_id"):
            return {
                "action_id": plan_res["action_id"],
                "kind": "day_plan",
                "summary": plan_res["summary"],
                "action": plan_res["action"],
                "spoken": plan_res["spoken_preview"],
            }

    # Plan 18 #1: Instant voice distraction parking
    m_dist = re.match(
        r"^(?:please\s+)?park\s+(?:a\s+)?distraction[:\s-]+(.+)$",
        text.strip(),
        flags=re.IGNORECASE,
    )
    if m_dist:
        note = m_dist.group(1).strip()
        if note:
            from ultron.daypilot.models import DistractionCreate

            active = r.get_active_focus()
            r.add_distraction(
                DistractionCreate(
                    text=note, session_id=active.id if active else None
                )
            )
            return {
                "immediate": True,
                "kind": "distraction_parked",
                "spoken": f"Parked distraction: {note}. Back to focus.",
            }

    # Plan 18 #8: Instant voice "Rebalance rest of today"
    if re.search(
        r"\b(?:rebalance|fix|re-?pack)\s+(?:the\s+rest\s+of\s+)?"
        r"(?:my\s+)?(?:day|today|schedule)\b",
        lower,
    ):
        from ultron.daypilot.rebalance import propose_rebalance_today

        reb = propose_rebalance_today(repo=r)
        if reb.get("action_id"):
            return {
                "action_id": reb["action_id"],
                "kind": "day_plan",
                "summary": reb["summary"],
                "spoken": f"{reb['summary']} Say yes to apply.",
            }
        return {
            "immediate": True,
            "kind": "rebalance_none",
            "spoken": reb.get("summary", "Your schedule is already balanced."),
        }

    # Plan 18 #9: Instant voice "How was my week / weekly review"
    if re.search(
        r"\b(?:how\s+was\s+my\s+week|"
        r"weekly\s+(?:review|digest|scorecard|summary))\b",
        lower,
    ):
        from ultron.daypilot.weekly_review import build_weekly_review

        rev = build_weekly_review(repo=r)
        return {
            "immediate": True,
            "kind": "weekly_review",
            "spoken": rev["spoken_summary"],
        }

    # Plan 18 #2: Instant voice "Start my evening review / shutdown"
    if re.search(
        r"\b(?:start\s+(?:my\s+)?)?evening\s+(?:review|debrief|shutdown)\b",
        lower,
    ):
        from ultron.daypilot.evening_debrief import get_debrief_snapshot

        snap = get_debrief_snapshot(repo=r)
        return {
            "immediate": True,
            "kind": "evening_debrief",
            "spoken": (
                f"Evening review for {snap['local_date']}: you completed "
                f"{snap['completed_count']} task(s), with {snap['unfinished_count']} "
                "still open. Tell me your top win or open Evening Debrief to "
                "roll over unfinished items."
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

    if name == "daypilot_focus_control":
        act_name = str(args.get("action") or "").lower().strip()
        if act_name == "start":
            mins = max(1, min(180, int(args.get("duration_min") or 25)))
            label = str(args.get("label") or "Deep Focus").strip()[:200] or "Deep Focus"
            sess = r.start_focus(FocusStartRequest(label=label, target_min=mins))
            return {
                "ok": True,
                "status": sess.status,
                "session_id": sess.id,
                "label": sess.label,
                "target_min": mins,
            }
        if act_name in ("pause", "resume", "complete", "cancel"):
            active = r.get_active_focus()
            if active is None:
                return {"ok": False, "error": "No active focus session."}
            updated = r.update_focus(
                FocusActionRequest(action=act_name, session_id=active.id)  # type: ignore[arg-type]
            )
            return {
                "ok": True,
                "status": updated.status,
                "session_id": updated.id,
                "label": updated.label,
            }
        return {"ok": False, "error": f"Unknown focus action: {act_name}"}

    if name == "daypilot_quick_reschedule":
        query = str(args.get("block_id_or_title") or "").strip()
        if not query:
            return {"ok": False, "error": "block_id_or_title is required."}
        today = local_today_str(settings.timezone)
        blocks = r.list_blocks(local_date=today)
        q_low = query.lower()
        target = next((b for b in blocks if b.id == query), None)
        if target is None:
            scored = [
                (difflib.SequenceMatcher(None, q_low, b.title.lower()).ratio(), b)
                for b in blocks
            ]
            exact_sub = [b for b in blocks if q_low in b.title.lower()]
            if len(exact_sub) == 1:
                target = exact_sub[0]
            elif scored:
                scored.sort(key=lambda pair: pair[0], reverse=True)
                if scored[0][0] >= 0.75:
                    target = scored[0][1]
        if target is None:
            return {
                "ok": False,
                "error": f"No time block matching '{query}' found today.",
            }
        dur = target.end_min - target.start_min
        if args.get("new_start_hhmm"):
            new_start = parse_hhmm(str(args["new_start_hhmm"]))
        else:
            shift = int(args.get("shift_minutes") or 30)
            new_start = max(0, min(1440 - dur, target.start_min + shift))
        new_end = min(1440, new_start + dur)
        prev_start, prev_end = target.start_min, target.end_min
        try:
            updated = r.update_block(
                target.id,
                TimeBlockUpdate(start_min=new_start, end_min=new_end),
            )
        except OverlapError as exc:
            free = _find_free_slots(blocks, min_duration_min=dur)
            return {
                "ok": False,
                "conflict": exc.conflict.message,
                "suggested_free_slots": [
                    {"start": _fmt_hhmm(s), "end": _fmt_hhmm(e)}
                    for s, e in free[:3]
                ],
            }
        record_voice_undo(
            {
                "kind": "block_time",
                "block_id": updated.id,
                "prev_start_min": prev_start,
                "prev_end_min": prev_end,
            }
        )
        return {
            "ok": True,
            "block_id": updated.id,
            "title": updated.title,
            "start": _fmt_hhmm(updated.start_min),
            "end": _fmt_hhmm(updated.end_min),
            "undo_available": True,
        }

    if name == "daypilot_complete_task":
        query = str(args.get("task_id_or_title") or "").strip()
        if not query:
            return {"ok": False, "error": "task_id_or_title is required."}
        strip_career = egress == "cloud" and not settings.allow_cloud_career_context
        open_tasks = [
            t
            for t in r.list_tasks()
            if t.status not in ("done", "archived")
            and not (strip_career and is_career_record(t))
        ]
        target = next((t for t in open_tasks if t.id == query), None)
        if target is None:
            q_low = query.lower()
            exact_sub = [t for t in open_tasks if q_low in t.title.lower()]
            if len(exact_sub) == 1:
                target = exact_sub[0]
            elif len(exact_sub) > 1:
                return {
                    "ok": False,
                    "ambiguous": True,
                    "candidates": [t.title for t in exact_sub[:5]],
                    "error": "Multiple open tasks match. Please specify which one.",
                }
            else:
                scored = [
                    (difflib.SequenceMatcher(None, q_low, t.title.lower()).ratio(), t)
                    for t in open_tasks
                ]
                scored.sort(key=lambda pair: pair[0], reverse=True)
                if scored and scored[0][0] >= 0.85:
                    if len(scored) > 1 and scored[1][0] >= 0.85:
                        return {
                            "ok": False,
                            "ambiguous": True,
                            "candidates": [t.title for _, t in scored[:3]],
                            "error": "Multiple open tasks match closely.",
                        }
                    target = scored[0][1]
        if target is None:
            return {"ok": False, "error": f"No open task matching '{query}'."}
        prev_status = target.status
        updated = r.update_task(target.id, TaskUpdate(status="done"))
        record_voice_undo(
            {
                "kind": "task_status",
                "task_id": updated.id,
                "prev_status": prev_status,
            }
        )
        return {
            "ok": True,
            "task_id": updated.id,
            "title": updated.title,
            "status": updated.status,
            "undo_available": True,
        }

    if name == "daypilot_prepare_best_day":
        from ultron.daypilot.ai_context import extract_and_repair_day_plan
        from ultron.daypilot.nl_time import parse_natural_date

        date_ref = str(args.get("date_ref") or "today")
        target_date = parse_natural_date(date_ref, settings.timezone)
        existing_blocks = r.list_blocks(local_date=target_date)
        free_slots = _find_free_slots(existing_blocks, min_duration_min=30)
        open_tasks = [
            t
            for t in r.list_tasks()
            if t.status not in ("done", "archived")
            and (t.scheduled_date in (None, target_date))
        ]
        heavy = (
            bool(args["heavy_workday"])
            if "heavy_workday" in args and args["heavy_workday"] is not None
            else settings.heavy_workday_mode
        )
        focus_goal = str(args.get("focus_goal") or "").strip()

        proposed_blocks: list[dict[str, Any]] = []
        used_titles: set[str] = set()
        if focus_goal and free_slots:
            s0, e0 = free_slots[0]
            dur = min(90, e0 - s0)
            proposed_blocks.append(
                {
                    "local_date": target_date,
                    "start_min": s0,
                    "end_min": s0 + dur,
                    "category": "life",
                    "title": focus_goal[:120],
                    "protected": False,
                }
            )
            used_titles.add(focus_goal.lower())
            rem_start = s0 + dur + 15
            if e0 - rem_start >= 30:
                free_slots[0] = (rem_start, e0)
            else:
                free_slots = free_slots[1:]

        # Slot top open tasks into remaining free windows
        ranked = sorted(
            open_tasks,
            key=lambda t: (
                0 if t.is_frog else 1,
                {"frog": 0, "core": 1, "normal": 2, "backlog": 3}.get(
                    t.priority_tier, 2
                ),
            ),
        )
        for task in ranked:
            if not free_slots or len(proposed_blocks) >= (3 if heavy else 5):
                break
            if task.title.lower() in used_titles:
                continue
            s0, e0 = free_slots[0]
            dur = max(30, min(int(task.estimated_min or 45), 90, e0 - s0))
            cat = (
                task.pillar
                if task.pillar in ("office", "youtube", "life")
                else "life"
            )
            proposed_blocks.append(
                {
                    "local_date": target_date,
                    "start_min": s0,
                    "end_min": s0 + dur,
                    "category": cat,
                    "title": task.title[:120],
                    "task_id": task.id,
                    "protected": False,
                }
            )
            used_titles.add(task.title.lower())
            rem_start = s0 + dur + 15
            if e0 - rem_start >= 30:
                free_slots[0] = (rem_start, e0)
            else:
                free_slots = free_slots[1:]

        # If no open tasks, propose a balanced Deep Work + Recharge starter block
        if not proposed_blocks and free_slots:
            s0, e0 = free_slots[0]
            dur = min(90, e0 - s0)
            proposed_blocks.append(
                {
                    "local_date": target_date,
                    "start_min": s0,
                    "end_min": s0 + dur,
                    "category": "life",
                    "title": "Deep Focus Sprint",
                    "protected": False,
                }
            )

        plan = extract_and_repair_day_plan(
            {
                "local_date": target_date,
                "rationale": (
                    f"Best Day plan for {target_date} built around "
                    f"{len(existing_blocks)} existing block(s)."
                ),
                "blocks": proposed_blocks,
                "new_tasks": [],
                "task_updates": [],
            },
            default_date=target_date,
            existing_blocks=existing_blocks,
        )
        if plan is None or not plan.blocks:
            return {
                "ok": False,
                "error": f"No free 30+ minute slots left on {target_date}.",
            }
        summary = f"Best Day Plan for {target_date}: {len(plan.blocks)} block(s)"
        act = r.create_pending_action("day_plan", summary, plan.model_dump())
        blk_preview = ", ".join(
            f"{b.title} ({_fmt_hhmm(b.start_min)}–{_fmt_hhmm(b.end_min)})"
            for b in plan.blocks[:4]
        )
        spoken = (
            f"I prepared your best day for {date_ref}: {blk_preview}. "
            "Say yes to apply it to your calendar, or cancel to dismiss."
        )
        return {
            "requires_approval": True,
            "action_id": act.action_id,
            "kind": "day_plan",
            "summary": summary,
            "spoken_preview": spoken,
            "blocks": [b.model_dump() for b in plan.blocks],
            "action": act.model_dump(),
        }

    if name == "daypilot_add_item":
        from ultron.daypilot.capacity import validate_no_overlap
        from ultron.daypilot.nl_time import parse_natural_date, parse_natural_time_range

        target = str(args.get("target") or "").strip().lower()
        title = str(args.get("title") or "").strip()[:240]
        if not title:
            return {"ok": False, "error": "title is required."}
        target_date = parse_natural_date(args.get("date"), settings.timezone)
        pillar = str(args.get("pillar") or "life")
        if pillar not in ("life", "youtube", "office"):
            pillar = "life"
        notes = str(args.get("notes") or "")

        if target == "calendar_block":
            raw_start = args.get("start_time")
            if not raw_start:
                free = _find_free_slots(
                    r.list_blocks(local_date=target_date),
                    min_duration_min=int(args.get("duration_min") or 60),
                )
                if not free:
                    return {
                        "ok": False,
                        "error": f"No free slot available on {target_date}.",
                    }
                s_min = free[0][0]
                e_min = min(free[0][1], s_min + int(args.get("duration_min") or 60))
            else:
                try:
                    s_min, e_min = parse_natural_time_range(
                        raw_start,
                        end_time=args.get("end_time"),
                        duration_min=args.get("duration_min"),
                    )
                except ValueError as exc:
                    return {"ok": False, "error": str(exc)}
            existing = r.list_blocks(local_date=target_date)
            conflict = validate_no_overlap(existing, s_min, e_min)
            if conflict is not None:
                free = _find_free_slots(existing, min_duration_min=e_min - s_min)
                return {
                    "ok": False,
                    "conflict": conflict.message,
                    "suggested_free_slots": [
                        {"start": _fmt_hhmm(s), "end": _fmt_hhmm(e)}
                        for s, e in free[:3]
                    ],
                }
            cat = str(args.get("category") or pillar)
            if cat not in (
                "office",
                "youtube",
                "life",
                "commitment",
                "anchor",
                "buffer",
            ):
                cat = "life"
            payload = {
                "local_date": target_date,
                "start_min": s_min,
                "end_min": e_min,
                "category": cat,
                "title": title[:200],
                "protected": False,
            }
            summary = (
                f"Add '{title}' to {target_date} "
                f"({_fmt_hhmm(s_min)}–{_fmt_hhmm(e_min)})"
            )
            act = r.create_pending_action("create_block", summary, payload)
        elif target == "task":
            prio = str(args.get("priority") or "normal")
            if prio not in ("frog", "core", "normal", "backlog"):
                prio = "normal"
            payload = {
                "title": title,
                "notes": notes,
                "pillar": pillar,
                "priority_tier": prio,
                "is_frog": prio == "frog",
                "scheduled_date": target_date,
                "estimated_min": max(2, min(480, int(args.get("duration_min") or 30))),
            }
            summary = f"Add task '{title}' for {target_date}"
            act = r.create_pending_action("create_task", summary, payload)
        elif target == "commitment":
            payload = {
                "title": title,
                "category": "family",
                "due_date": target_date,
                "notes": notes,
            }
            summary = f"Add commitment '{title}' due {target_date}"
            act = r.create_pending_action("create_commitment", summary, payload)
        elif target == "goal":
            area_map = {"office": "career", "youtube": "youtube_ai", "life": "learning"}
            payload = {
                "area": area_map.get(pillar, "learning"),
                "title": title,
                "target_date": target_date,
            }
            summary = f"Add goal '{title}'"
            act = r.create_pending_action("create_goal", summary, payload)
        elif target == "habit":
            payload = {
                "title": title[:120],
                "target_min": max(1, min(240, int(args.get("duration_min") or 15))),
            }
            summary = f"Add daily habit '{title}'"
            act = r.create_pending_action("create_habit", summary, payload)
        elif target == "video":
            channels = r.list_channels()
            ch_id = str(
                args.get("channel_id")
                or (channels[0].id if channels else "channel_a")
            )
            payload = {
                "channel_id": ch_id,
                "title": title,
                "stage": "idea",
            }
            summary = f"Add YouTube video idea '{title}'"
            act = r.create_pending_action("create_video", summary, payload)
        elif target == "learning":
            payload = {"topic": title, "notes": notes, "status": "queued"}
            summary = f"Add learning item '{title}'"
            act = r.create_pending_action("create_learning", summary, payload)
        else:
            return {"ok": False, "error": f"Unsupported target: {target}"}

        return {
            "requires_approval": True,
            "action_id": act.action_id,
            "kind": act.kind,
            "summary": act.summary,
            "status": act.status,
            "action": act.model_dump(),
        }

    if name == "daypilot_remove_item":
        from ultron.daypilot.nl_time import parse_natural_date

        target = str(args.get("target") or "").strip().lower()
        q = str(args.get("id_or_title") or "").strip()
        if not q:
            return {"ok": False, "error": "id_or_title is required."}
        q_low = q.lower()
        if target == "calendar_block":
            target_date = parse_natural_date(args.get("date"), settings.timezone)
            blocks = r.list_blocks(local_date=target_date)
            matches = [b for b in blocks if b.id == q or q_low in b.title.lower()]
            if not matches:
                return {
                    "ok": False,
                    "error": f"No block matching '{q}' on {target_date}.",
                }
            if len(matches) > 1:
                return {
                    "ok": False,
                    "ambiguous": True,
                    "candidates": [b.title for b in matches[:5]],
                }
            blk = matches[0]
            summary = (
                f"Remove block '{blk.title}' ({_fmt_hhmm(blk.start_min)}–"
                f"{_fmt_hhmm(blk.end_min)})"
            )
            act = r.create_pending_action(
                "delete_block", summary, {"block_id": blk.id}
            )
        elif target == "task":
            tasks = [t for t in r.list_tasks() if t.status != "archived"]
            matches = [t for t in tasks if t.id == q or q_low in t.title.lower()]
            if not matches:
                return {"ok": False, "error": f"No task matching '{q}'."}
            if len(matches) > 1:
                return {
                    "ok": False,
                    "ambiguous": True,
                    "candidates": [t.title for t in matches[:5]],
                }
            tsk = matches[0]
            summary = f"Remove task '{tsk.title}'"
            act = r.create_pending_action(
                "delete_task", summary, {"task_id": tsk.id}
            )
        else:
            return {"ok": False, "error": f"Unsupported target: {target}"}
        return {
            "requires_approval": True,
            "action_id": act.action_id,
            "kind": act.kind,
            "summary": act.summary,
            "status": act.status,
            "action": act.model_dump(),
        }

    return {"error": f"Unknown DayPilot tool: {name}"}
