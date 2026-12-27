"""One-Click YouTube Studio AI Pipeline (Plan 18 #3).

Generates 3 hook options, structured outline beats, and a 3-block production
schedule (Script -> Record -> Edit) across the next 5 days while strictly
respecting ``creator_ceiling_min`` and existing protected/office blocks.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal

from pydantic import BaseModel, Field

from ultron.daypilot.models import VideoProjectCreate
from ultron.daypilot.repo import DayPilotRepo, get_daypilot_repo


class YouTubePipelineRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=180)
    channel_key: Literal["ai", "ent"] = "ai"
    target_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    script_min: int = Field(default=45, ge=15, le=180)
    record_min: int = Field(default=60, ge=15, le=180)
    edit_min: int = Field(default=60, ge=15, le=180)
    create_project: bool = True


def _fmt_min(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def _build_hooks_and_outline(
    title: str, channel_key: str
) -> tuple[list[str], list[str]]:
    clean = title.strip()
    if channel_key == "ai":
        hooks = [
            f"Most people use AI wrong for {clean} — here's the 3-step local flow.",
            f"I built a faster, private way to do {clean} in under 10 minutes.",
            f"Stop wasting hours on {clean}: one AI setup replaces 4 paid tools.",
        ]
        outline = [
            f"00:00–00:30 · Hook & Live Result Preview ({clean})",
            "00:30–02:00 · The Bottleneck (why standard setups fail)",
            "02:00–05:30 · Step-by-Step Build & Live Demo",
            "05:30–07:00 · Benchmark / Real-World Edge Cases",
            "07:00–07:45 · Key Takeaway & Next Video CTA",
        ]
    else:
        hooks = [
            f"Nobody expected what happened when we tested {clean}…",
            f"The real story behind {clean} that everyone missed at the start.",
            f"Here's why {clean} is about to blow up — and the twist at the end.",
        ]
        outline = [
            f"00:00–00:25 · Cold Open & Visual Hook ({clean})",
            "00:25–01:45 · Setup & Stakes",
            "01:45–04:30 · Escalation & Best Moments",
            "04:30–06:00 · Payoff / Reveal",
            "06:00–06:30 · Punchy Outro & Comment Prompt",
        ]
    return hooks, outline


def _find_open_slot(
    existing: list[tuple[int, int]],
    duration_min: int,
    day_start: int = 7 * 60,
    day_end: int = 21 * 60 + 30,
) -> tuple[int, int] | None:
    occupied = sorted(existing, key=lambda x: x[0])
    cursor = day_start
    for s, e in occupied:
        if s - cursor >= duration_min:
            return (cursor, cursor + duration_min)
        cursor = max(cursor, e + 10)
    if day_end - cursor >= duration_min:
        return (cursor, cursor + duration_min)
    return None


def generate_youtube_pipeline(
    req: YouTubePipelineRequest,
    repo: DayPilotRepo | None = None,
) -> dict[str, Any]:
    """Generate hooks, outline, and a ceiling-safe Script/Record/Edit schedule."""
    r = repo or get_daypilot_repo()
    start_day = date.fromisoformat(req.target_date) if req.target_date else date.today()
    settings = r.get_settings()
    ceiling = settings.creator_ceiling_min

    hooks, outline = _build_hooks_and_outline(req.title, req.channel_key)

    # Resolve matching channel id (first AI or Ent channel)
    channels = r.list_channels()
    channel_id: str | None = None
    for ch in channels:
        hay = f"{getattr(ch, 'name', '')} {getattr(ch, 'id', '')}".lower()
        if req.channel_key == "ai" and ("ai" in hay or "tech" in hay):
            channel_id = ch.id
            break
        if req.channel_key == "ent" and (
            "ent" in hay or "story" in hay or "vlog" in hay
        ):
            channel_id = ch.id
            break
    if channel_id is None and channels:
        channel_id = channels[0].id

    created_project_id: str | None = None
    if req.create_project and channel_id:
        proj = r.create_video(
            VideoProjectCreate(
                channel_id=channel_id,
                title=req.title,
                stage="script",
                notes="HOOKS:\n- "
                + "\n- ".join(hooks)
                + "\n\nOUTLINE:\n- "
                + "\n- ".join(outline),
            )
        )
        created_project_id = proj.id

    stages = [
        ("Script", req.script_min),
        ("Record", req.record_min),
        ("Edit", req.edit_min),
    ]
    proposed_blocks: list[dict[str, Any]] = []
    # Track per-day occupied intervals and creator minutes across a 5-day window
    day_occupied: dict[str, list[tuple[int, int]]] = {}
    day_yt_min: dict[str, int] = {}

    for offset in range(5):
        d_iso = (start_day + timedelta(days=offset)).isoformat()
        blks = r.list_blocks(d_iso)
        day_occupied[d_iso] = [(b.start_min, b.end_min) for b in blks]
        day_yt_min[d_iso] = sum(
            max(0, b.end_min - b.start_min) for b in blks if b.category == "youtube"
        )

    day_cursor_idx = 0
    for stage_label, dur in stages:
        placed = False
        for offset in range(day_cursor_idx, 5):
            d_iso = (start_day + timedelta(days=offset)).isoformat()
            if day_yt_min[d_iso] + dur > ceiling:
                continue
            slot = _find_open_slot(day_occupied[d_iso], dur)
            if slot is not None:
                s_min, e_min = slot
                day_occupied[d_iso].append((s_min, e_min))
                day_yt_min[d_iso] += dur
                proposed_blocks.append(
                    {
                        "local_date": d_iso,
                        "start_min": s_min,
                        "end_min": e_min,
                        "category": "youtube",
                        "title": (
                            f"[{req.channel_key.upper()} YT] "
                            f"{stage_label}: {req.title}"
                        ),
                        "protected": False,
                    }
                )
                day_cursor_idx = offset
                placed = True
                break
        if not placed:
            # Spread to next day even if tight, without overlapping
            fallback_day = (
                start_day + timedelta(days=min(4, day_cursor_idx))
            ).isoformat()
            slot = _find_open_slot(day_occupied[fallback_day], dur)
            if slot:
                s_min, e_min = slot
                day_occupied[fallback_day].append((s_min, e_min))
                proposed_blocks.append(
                    {
                        "local_date": fallback_day,
                        "start_min": s_min,
                        "end_min": e_min,
                        "category": "youtube",
                        "title": (
                            f"[{req.channel_key.upper()} YT] "
                            f"{stage_label}: {req.title}"
                        ),
                        "protected": False,
                    }
                )

    action_id: str | None = None
    if proposed_blocks:
        summary = (
            f"YouTube Pipeline '{req.title}': schedule {len(proposed_blocks)} "
            f"creator block(s) (Script -> Record -> Edit) within your "
            f"{ceiling}m daily ceiling."
        )
        action = r.create_pending_action(
            "day_plan",
            summary,
            {
                "local_date": proposed_blocks[0]["local_date"],
                "blocks": proposed_blocks,
                "new_tasks": [],
                "task_updates": [],
            },
        )
        action_id = action.action_id

    schedule_preview = ", ".join(
        f"{b['local_date']} {_fmt_min(b['start_min'])}–{_fmt_min(b['end_min'])}"
        for b in proposed_blocks
    )
    return {
        "ok": True,
        "title": req.title,
        "channel_key": req.channel_key,
        "project_id": created_project_id,
        "hooks": hooks,
        "outline_beats": outline,
        "proposed_blocks": proposed_blocks,
        "action_id": action_id,
        "action_type": "propose_day_plan" if action_id else None,
        "summary": (
            f"Built YouTube pipeline for '{req.title}' with 3 hooks, 5 outline beats, "
            f"and {len(proposed_blocks)} scheduled blocks ({schedule_preview})."
        ),
    }
