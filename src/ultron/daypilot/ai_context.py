"""AI-First Full-Context Snapshot & Resilient LLM Day Architect for DayPilot.

Provides:
- Privacy-sanitized yesterday / today / tomorrow / 7-day LLM context snapshots
  routed through ``privacy.sanitize_for_ai()``.
- Small-LLM resilient JSON extraction, Pydantic repair, and protected-overlap
  auto-skipping for ``ProposedDayPlan``.
- Bounded-timeout (15s) Local Ollama & Cloud OmniRoute coach orchestration
  with automatic deterministic offline fallback via ``run_offline_coach()``.
"""

from __future__ import annotations

import json
import logging
import os
import re
from datetime import date, timedelta
from typing import Any

import httpx

from ultron.daypilot.calendar_engine import build_calendar_range
from ultron.daypilot.capacity import find_free_slots, validate_no_overlap
from ultron.daypilot.coach import (
    PERSONA_TONES,
    run_offline_coach,
    try_fast_journal_or_agenda_command,
)
from ultron.daypilot.indicators import compute_friction_radar
from ultron.daypilot.models import (
    ProposedDayPlan,
    ProposedPlanBlock,
    ProposedPlanTask,
    ProposedPlanTaskUpdate,
    TimeBlock,
)
from ultron.daypilot.privacy import Egress, is_career_record, sanitize_for_ai
from ultron.daypilot.repo import DayPilotRepo
from ultron.daypilot.schedule import local_today_str, utc_iso_to_local_date
from ultron.daypilot.sleep import evaluate_sleep, parse_hhmm

log = logging.getLogger("ultron.daypilot.ai")

LLM_TIMEOUT = httpx.Timeout(15.0, connect=3.0)
_VALID_CATEGORIES = ("office", "youtube", "life", "commitment", "anchor", "buffer")
_VALID_PILLARS = ("office", "youtube", "life")
_VALID_TIERS = ("frog", "core", "normal", "backlog")
_VALID_ENERGY = ("high", "medium", "low")


def resolve_date_ref(date_ref: str | None, tz_name: str) -> str:
    """Resolve ``yesterday``, ``today``, ``tomorrow``, or ``YYYY-MM-DD``."""
    today = date.fromisoformat(local_today_str(tz_name))
    ref = (date_ref or "today").strip().lower()
    if ref in ("", "today"):
        return today.isoformat()
    if ref == "yesterday":
        return (today - timedelta(days=1)).isoformat()
    if ref == "tomorrow":
        return (today + timedelta(days=1)).isoformat()
    return date.fromisoformat(ref).isoformat()


def _raw_day_snapshot(
    repo: DayPilotRepo,
    target_date: str,
    *,
    tz_name: str,
    strip_career: bool,
) -> dict[str, Any]:
    all_tasks = repo.list_tasks()
    day_tasks = [
        t
        for t in all_tasks
        if t.scheduled_date == target_date and t.status != "archived"
    ]
    blocks = repo.list_blocks(local_date=target_date)
    free_slots = find_free_slots(blocks, 30, max_suggestions=5)
    checkin = repo.get_checkin(target_date)
    career_pat = r"\b(innodata|office|employer|client|salary)\b"

    def _safe_text(val: str) -> str:
        if not val:
            return ""
        if strip_career and (
            is_career_record({"title": val})
            or bool(re.search(career_pat, val, re.I))
        ):
            return "[redacted career note]"
        return val

    task_by_id = {t.id: t for t in all_tasks}
    focus_sessions = repo.list_focus_sessions()
    day_focus_min = 0
    focus_labels: list[dict[str, str]] = []
    for s in focus_sessions:
        try:
            s_date = utc_iso_to_local_date(s.started_at_utc, tz_name)
        except Exception:
            continue
        if s_date == target_date:
            linked = task_by_id.get(s.task_id) if s.task_id else None
            is_office_focus = bool(
                linked and (linked.career_restricted or linked.pillar == "office")
            ) or bool(re.search(career_pat, s.label or "", re.I))
            if strip_career and is_office_focus:
                continue
            day_focus_min += max(0, s.elapsed_sec // 60)
            focus_labels.append({"label": _safe_text(s.label)})

    commitments = [
        {
            "id": c.id,
            "title": c.title,
            "category": c.category,
            "due_date": c.due_date,
            "status": c.status,
        }
        for c in repo.list_commitments()
        if c.due_date == target_date
    ]
    habit_logs = [
        {"habit_id": h.habit_id, "status": h.status}
        for h in repo.list_habit_logs()
        if h.local_date == target_date
    ]

    return {
        "local_date": target_date,
        "tasks_done": [
            {
                "id": t.id,
                "title": t.title,
                "pillar": t.pillar,
                "career_restricted": t.career_restricted,
            }
            for t in day_tasks
            if t.status == "done"
        ],
        "tasks_open": [
            {
                "id": t.id,
                "title": t.title,
                "pillar": t.pillar,
                "career_restricted": t.career_restricted,
                "priority_tier": t.priority_tier,
                "is_frog": t.is_frog,
                "estimated_min": t.estimated_min,
                "energy_required": t.energy_required,
                "postpone_count": t.postpone_count,
            }
            for t in day_tasks
            if t.status != "done"
        ],
        "blocks": [
            {
                "id": b.id,
                "start_min": b.start_min,
                "end_min": b.end_min,
                "category": b.category,
                "title": b.title,
                "protected": b.protected,
            }
            for b in blocks
        ],
        "free_slots": [s.model_dump() for s in free_slots],
        "focus_minutes": day_focus_min,
        "focus_labels": focus_labels[:5],
        "checkin": {
            "main_outcome": _safe_text(checkin.main_outcome),
            "evening_wins": _safe_text(checkin.evening_wins),
            "evening_carry_note": _safe_text(checkin.evening_carry_note),
            "office_shutdown_done": checkin.office_shutdown_done,
        },
        "commitments": commitments,
        "habit_logs": habit_logs,
    }


def build_day_snapshot_for_ai(
    repo: DayPilotRepo,
    date_ref: str | None = "today",
    *,
    egress: Egress = "cloud",
) -> dict[str, Any] | None:
    """Return a privacy-sanitized snapshot for yesterday, today, tomorrow, or a date."""
    settings = repo.get_settings()
    if settings.ai_mode == "offline" or (
        settings.ai_mode == "local" and egress == "cloud"
    ):
        return None
    target = resolve_date_ref(date_ref, settings.timezone)
    strip_career = egress == "cloud" and not settings.allow_cloud_career_context
    raw = _raw_day_snapshot(
        repo, target, tz_name=settings.timezone, strip_career=strip_career
    )
    return sanitize_for_ai(
        raw,
        ai_mode=settings.ai_mode,
        egress=egress,
        allow_cloud_career_context=settings.allow_cloud_career_context,
    )


def build_full_daypilot_brief(
    repo: DayPilotRepo,
    *,
    egress: Egress = "cloud",
) -> dict[str, Any] | None:
    """Build full yesterday/today/tomorrow/7-day privacy-sanitized brief for LLMs."""
    settings = repo.get_settings()
    if settings.ai_mode == "offline" or (
        settings.ai_mode == "local" and egress == "cloud"
    ):
        return None

    tz = settings.timezone
    today = date.fromisoformat(local_today_str(tz))
    yesterday_str = (today - timedelta(days=1)).isoformat()
    today_str = today.isoformat()
    tomorrow_str = (today + timedelta(days=1)).isoformat()
    horizon_end = (today + timedelta(days=6)).isoformat()
    strip_career = egress == "cloud" and not settings.allow_cloud_career_context

    all_tasks = repo.list_tasks()
    sleep_ev = evaluate_sleep(
        settings.bedtime_hhmm, settings.wake_hhmm, settings.sleep_target_min
    )
    cal = build_calendar_range(
        start_date=today_str,
        end_date=horizon_end,
        blocks=repo.list_blocks_range(today_str, horizon_end),
        tasks=all_tasks,
        commitments=repo.list_commitments(),
        videos=repo.list_videos(),
        goals=repo.list_goals(),
    )

    raw = {
        "timezone": tz,
        "heavy_workday_mode": settings.heavy_workday_mode,
        "sleep_window": sleep_ev.model_dump(),
        "yesterday": _raw_day_snapshot(
            repo, yesterday_str, tz_name=tz, strip_career=strip_career
        ),
        "today": _raw_day_snapshot(
            repo, today_str, tz_name=tz, strip_career=strip_career
        ),
        "tomorrow": _raw_day_snapshot(
            repo, tomorrow_str, tz_name=tz, strip_career=strip_career
        ),
        "week_horizon_stats": [
            {
                "date": d["local_date"],
                "stats": d["stats"],
                "free_slots": d["free_slots"][:3],
            }
            for d in cal["days"]
        ],
        "youtube_active": [
            {
                "id": v.id,
                "channel_id": v.channel_id,
                "title": v.title,
                "stage": v.stage,
                "target_publish_date": v.target_publish_date,
            }
            for v in repo.list_videos()
            if v.stage != "published"
        ][:8],
        "goals": [
            {
                "id": g.id,
                "area": g.area,
                "title": g.title,
                "target_date": g.target_date,
            }
            for g in repo.list_goals()
        ][:6],
        "friction_radar": [
            {
                "id": f.id,
                "title": f.title,
                "pillar": f.pillar,
                "career_restricted": f.career_restricted,
                "postpone_count": f.postpone_count,
            }
            for f in compute_friction_radar(all_tasks, exclude_career=strip_career)
        ][:5],
    }

    return sanitize_for_ai(
        raw,
        ai_mode=settings.ai_mode,
        egress=egress,
        allow_cloud_career_context=settings.allow_cloud_career_context,
    )


# ── Small-LLM JSON Extraction & Repair Pipeline ─────────────────────────────


def _extract_outermost_json(text: str) -> dict[str, Any] | None:
    """Strip markdown fences and extract the outermost balanced JSON object."""
    cleaned = re.sub(r"```(?:json)?\s*", "", text or "", flags=re.I)
    cleaned = cleaned.replace("```", "").strip()
    start = cleaned.find("{")
    if start < 0:
        return None
    depth = 0
    in_str = False
    escape = False
    for idx in range(start, len(cleaned)):
        ch = cleaned[idx]
        if escape:
            escape = False
            continue
        if ch == "\\" and in_str:
            escape = True
            continue
        if ch == '"':
            in_str = not in_str
            continue
        if in_str:
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                try:
                    obj = json.loads(cleaned[start : idx + 1])
                    return obj if isinstance(obj, dict) else None
                except json.JSONDecodeError:
                    return None
    return None


def _coerce_minutes(val: Any) -> int | None:
    if isinstance(val, int) and 0 <= val <= 1440:
        return val
    if isinstance(val, str):
        s = val.strip()
        if s.isdigit():
            n = int(s)
            return n if 0 <= n <= 1440 else None
        try:
            return parse_hhmm(s)
        except Exception:
            return None
    return None


def extract_and_repair_day_plan(
    raw_obj: dict[str, Any] | str,
    *,
    default_date: str,
    existing_blocks: list[TimeBlock],
) -> ProposedDayPlan | None:
    """Repair and validate an LLM-proposed day plan, skipping protected overlaps."""
    data = (
        _extract_outermost_json(raw_obj)
        if isinstance(raw_obj, str)
        else (raw_obj if isinstance(raw_obj, dict) else None)
    )
    if not data:
        return None
    if "proposed_plan" in data and isinstance(data["proposed_plan"], dict):
        data = data["proposed_plan"]

    plan_date = str(data.get("local_date") or default_date).strip()
    try:
        date.fromisoformat(plan_date)
    except ValueError:
        plan_date = default_date

    rationale = str(data.get("rationale") or "").strip()[:500]
    protected_blocks = [
        b for b in existing_blocks if b.local_date == plan_date and b.protected
    ]
    accepted_blocks: list[ProposedPlanBlock] = []
    running_existing = list(protected_blocks)
    skipped_conflicts: list[str] = []

    for item in data.get("blocks") or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:200]
        if not title:
            continue
        s_min = _coerce_minutes(
            item.get("start_min")
            if item.get("start_min") is not None
            else item.get("start_hhmm")
        )
        e_min = _coerce_minutes(
            item.get("end_min")
            if item.get("end_min") is not None
            else item.get("end_hhmm")
        )
        if s_min is None or e_min is None or e_min <= s_min or s_min >= 1440:
            skipped_conflicts.append(f"'{title}' (invalid time range)")
            continue
        blk_date = str(item.get("local_date") or plan_date).strip()
        try:
            date.fromisoformat(blk_date)
        except ValueError:
            blk_date = plan_date
        cat = str(item.get("category") or "life").strip().lower()
        if cat not in _VALID_CATEGORIES:
            cat = "life"
        conflict = validate_no_overlap(running_existing, s_min, e_min)
        if conflict is not None:
            skipped_conflicts.append(f"'{title}' ({conflict.message})")
            continue
        pb = ProposedPlanBlock(
            local_date=blk_date,
            start_min=s_min,
            end_min=e_min,
            category=cat,  # type: ignore[arg-type]
            title=title,
            protected=bool(item.get("protected", False)),
            task_id=str(item["task_id"]) if item.get("task_id") else None,
        )
        accepted_blocks.append(pb)
        running_existing.append(
            TimeBlock(
                id=f"tmp_ai_{len(running_existing)}",
                local_date=blk_date,
                start_min=s_min,
                end_min=e_min,
                category=pb.category,
                title=pb.title,
                protected=pb.protected,
            )
        )

    accepted_tasks: list[ProposedPlanTask] = []
    for item in data.get("new_tasks") or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:240]
        if not title:
            continue
        pillar = str(item.get("pillar") or "life").strip().lower()
        if pillar not in _VALID_PILLARS:
            pillar = "life"
        tier = str(item.get("priority_tier") or "normal").strip().lower()
        if tier not in _VALID_TIERS:
            tier = "normal"
        energy = str(item.get("energy_required") or "medium").strip().lower()
        if energy not in _VALID_ENERGY:
            energy = "medium"
        est = item.get("estimated_min", 25)
        try:
            est_int = max(5, min(480, int(est)))
        except (TypeError, ValueError):
            est_int = 25
        accepted_tasks.append(
            ProposedPlanTask(
                title=title,
                pillar=pillar,  # type: ignore[arg-type]
                priority_tier=tier,  # type: ignore[arg-type]
                is_frog=bool(item.get("is_frog", tier == "frog")),
                energy_required=energy,  # type: ignore[arg-type]
                estimated_min=est_int,
                scheduled_date=str(item.get("scheduled_date") or plan_date),
            )
        )

    accepted_updates: list[ProposedPlanTaskUpdate] = []
    for item in data.get("task_updates") or []:
        if not isinstance(item, dict) or not item.get("task_id"):
            continue
        try:
            accepted_updates.append(ProposedPlanTaskUpdate(**item))
        except Exception:
            continue

    if not accepted_blocks and not accepted_tasks and not accepted_updates:
        return None

    return ProposedDayPlan(
        local_date=plan_date,
        rationale=rationale,
        blocks=accepted_blocks,
        new_tasks=accepted_tasks,
        task_updates=accepted_updates,
        skipped_conflicts=skipped_conflicts,
    )


def _call_llm_for_daypilot(
    *,
    ai_mode: str,
    system_prompt: str,
    user_prompt: str,
) -> str:
    """Call local Ollama or Cloud OmniRoute with a strict 15-second timeout."""
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    if ai_mode == "local":
        host = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
        model = (
            os.environ.get("ULTRON_LOCAL_MODEL")
            or os.environ.get("OMNIROUTE_LOCAL_FALLBACK")
            or "qwen3.5:2b"
        )
        resp = httpx.post(
            f"{host}/api/chat",
            json={"model": model, "messages": messages, "stream": False},
            timeout=LLM_TIMEOUT,
        )
        resp.raise_for_status()
        data = resp.json()
        return str(data.get("message", {}).get("content", "")).strip()

    # Cloud mode via OmniRoute (OpenAI-compatible)
    base = os.environ.get("OMNIROUTE_URL", "http://127.0.0.1:20128/v1").rstrip("/")
    if not base.endswith("/v1"):
        base = f"{base}/v1"
    model = (
        os.environ.get("ULTRON_CLOUD_MODEL")
        or os.environ.get("OMNIROUTE_MODEL")
        or "ultron-free"
    )
    headers: dict[str, str] = {"Content-Type": "application/json"}
    api_key = os.environ.get("OMNIROUTE_API_KEY", "").strip()
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    resp = httpx.post(
        f"{base}/chat/completions",
        headers=headers,
        json={"model": model, "messages": messages, "temperature": 0.3},
        timeout=LLM_TIMEOUT,
    )
    resp.raise_for_status()
    data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        return ""
    return str(choices[0].get("message", {}).get("content", "")).strip()


def run_llm_daypilot_coach(
    repo: DayPilotRepo,
    *,
    prompt: str = "",
    playbook: str | None = None,
    persona: str = "jarvis",
) -> dict[str, Any]:
    """AI-first coach: uses Ollama/Cloud LLM when enabled, else offline coach."""
    if prompt and not playbook:
        fast = try_fast_journal_or_agenda_command(
            repo, prompt=prompt, persona=persona
        )
        if fast is not None:
            return fast

    settings = repo.get_settings()
    if settings.ai_mode == "offline" or playbook in (
        "restart_10m",
        "heavy_workday",
        "next_action",
        "weekly_plan",
        "youtube_next",
    ):
        res = run_offline_coach(
            repo, prompt=prompt, playbook=playbook, persona=persona
        )
        res.setdefault("ai_mode_used", "offline")
        res.setdefault("fallback_used", False)
        return res

    egress: Egress = "local" if settings.ai_mode == "local" else "cloud"
    brief = build_full_daypilot_brief(repo, egress=egress)
    if brief is None:
        res = run_offline_coach(
            repo, prompt=prompt, playbook=playbook, persona=persona
        )
        res["ai_mode_used"] = "offline"
        res["fallback_used"] = True
        return res

    p_key = persona.lower() if persona.lower() in PERSONA_TONES else "jarvis"
    tone = PERSONA_TONES[p_key]
    today_str = local_today_str(settings.timezone)
    system_prompt = (
        f"You are {tone['name']} ({tone['role']}), the AI-first DayPilot planner. "
        "Use the live DayPilot JSON context (yesterday, today, tomorrow, week "
        "horizon, free slots, YouTube, goals, friction radar). Reply concisely. "
        "When proposing a schedule or tasks, include a JSON object with keys: "
        '{"reply": "short explanation", "proposed_plan": {"local_date": '
        '"YYYY-MM-DD", "rationale": "...", "blocks": [{"local_date": '
        '"YYYY-MM-DD", "start_hhmm": "HH:MM", "end_hhmm": "HH:MM", '
        '"category": "office|youtube|life|commitment|anchor|buffer", '
        '"title": "...", "protected": false}], "new_tasks": [{"title": "...", '
        '"pillar": "office|youtube|life", "priority_tier": "frog|core|normal", '
        '"estimated_min": 30, "scheduled_date": "YYYY-MM-DD"}]}}. '
        f"Protect sleep ({settings.bedtime_hhmm}-{settings.wake_hhmm}), no overlaps."
    )
    req_text = prompt or "Plan my perfect day based on yesterday and today."
    user_payload = (
        f"User request: {req_text}\n\n"
        f"DayPilot context JSON:\n{json.dumps(brief, ensure_ascii=False)}"
    )

    try:
        raw_reply = _call_llm_for_daypilot(
            ai_mode=settings.ai_mode,
            system_prompt=system_prompt,
            user_prompt=user_payload,
        )
    except Exception as exc:
        log.warning(
            "DayPilot %s LLM failed (%s); falling back offline",
            settings.ai_mode,
            exc,
        )
        res = run_offline_coach(
            repo, prompt=prompt, playbook=playbook, persona=persona
        )
        res["ai_mode_used"] = "offline"
        res["fallback_used"] = True
        res["fallback_reason"] = str(exc)[:160]
        return res

    parsed_json = _extract_outermost_json(raw_reply)
    reply_text = (
        str(parsed_json.get("reply")).strip()
        if parsed_json and parsed_json.get("reply")
        else re.sub(r"```(?:json)?[\s\S]*?```", "", raw_reply, flags=re.I).strip()
        or raw_reply
    )

    target_date = today_str
    if parsed_json:
        pp = parsed_json.get("proposed_plan")
        if isinstance(pp, dict) and pp.get("local_date"):
            target_date = str(pp["local_date"])
    existing_blocks = repo.list_blocks(local_date=target_date)
    plan = (
        extract_and_repair_day_plan(
            parsed_json, default_date=target_date, existing_blocks=existing_blocks
        )
        if parsed_json
        else None
    )

    proposed_actions: list[dict[str, Any]] = []
    if plan is not None:
        summary = (
            f"Day Plan for {plan.local_date}: "
            f"{len(plan.blocks)} block(s), {len(plan.new_tasks)} task(s)"
        )
        act = repo.create_pending_action(
            kind="day_plan",
            summary=summary,
            payload=plan.model_dump(),
        )
        proposed_actions.append(act.model_dump())

    if prompt.strip():
        repo.add_chat_message(p_key, "user", prompt.strip())
    repo.add_chat_message(p_key, "assistant", reply_text)

    return {
        "persona": p_key,
        "persona_name": tone["name"],
        "message": reply_text,
        "reply": reply_text,
        "proposed_actions": proposed_actions,
        "proposed_plan": plan.model_dump() if plan else None,
        "ai_mode_used": settings.ai_mode,
        "fallback_used": False,
    }
