"""Dual-channel YouTube WIP guard, Channel B text-free QA, and micro-step generator.

Pure domain module: zero database, framework, or LLM dependencies.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from ultron.daypilot.models import Channel, VideoProject, VideoStage

VIDEO_STAGES: tuple[VideoStage, ...] = (
    "idea",
    "research",
    "script",
    "record",
    "edit",
    "qa",
    "published",
)

STAGE_LABELS: dict[VideoStage, str] = {
    "idea": "1. Idea & Validate",
    "research": "2. Research & Outline",
    "script": "3. Script / Storyboard",
    "record": "4. Record / Visual Assets",
    "edit": "5. Time-Boxed Edit",
    "qa": "6. QA, Licensing & Thumbnail/SEO",
    "published": "7. Scheduled / Published",
}

ACTIVE_STAGES: frozenset[VideoStage] = frozenset(
    {"research", "script", "record", "edit", "qa"}
)


@dataclass(frozen=True)
class WipCheckResult:
    allowed: bool
    active_count: int
    wip_limit: int
    warning: str | None = None


def check_wip_limit(
    channel: Channel,
    projects: Sequence[VideoProject],
    target_stage: VideoStage,
    *,
    project_id: str | None = None,
) -> WipCheckResult:
    """Check whether moving/creating a video in ``target_stage`` exceeds WIP limit."""
    active_others = [
        p
        for p in projects
        if p.channel_id == channel.id
        and p.id != project_id
        and p.stage in ACTIVE_STAGES
    ]
    active_count = len(active_others)
    if target_stage not in ACTIVE_STAGES:
        return WipCheckResult(
            allowed=True,
            active_count=active_count,
            wip_limit=channel.wip_limit,
        )
    if active_count >= channel.wip_limit:
        return WipCheckResult(
            allowed=False,
            active_count=active_count,
            wip_limit=channel.wip_limit,
            warning=(
                f"WIP limit reached for {channel.name} "
                f"({active_count}/{channel.wip_limit} active videos). "
                "Finish or publish one before starting another."
            ),
        )
    return WipCheckResult(
        allowed=True,
        active_count=active_count,
        wip_limit=channel.wip_limit,
    )


def check_channel_b_qa(
    channel: Channel,
    project: VideoProject,
    target_stage: VideoStage,
) -> list[str]:
    """Return QA guardrail blockers when publishing on a text-free-enforced channel."""
    issues: list[str] = []
    if not channel.enforce_text_free_visuals:
        return issues
    if target_stage == "published":
        if not project.text_free_verified:
            issues.append(
                "Channel B Text-Free Visual Verification is required before publishing "
                "(confirm zero visible captions, titles, labels, signs, logos, "
                "or watermarks)."
            )
        if not project.asset_license_notes.strip():
            issues.append("Add asset license / attribution notes before publishing.")
    return issues


_STAGE_MICRO_STEPS: dict[VideoStage, tuple[str, int]] = {
    "idea": ("Validate hook, angle & 3 bullet takeaways", 20),
    "research": ("Gather 3 core facts/demos & write rough outline", 30),
    "script": ("Draft tight 60s hook + beat-by-beat script/storyboard", 35),
    "record": ("Capture A-roll / AI visual scenes (text-free check)", 40),
    "edit": ("Time-boxed rough cut + audio/SFX pass", 45),
    "qa": ("Run QA checklist, licensing log, thumbnail & title", 25),
    "published": ("Pin comment & log 48h retention note", 15),
}


def next_micro_step_for_video(
    project: VideoProject,
    channel: Channel,
) -> dict[str, Any]:
    """Generate one concrete 15–45m Today task spec for the video's stage."""
    action, est_min = _STAGE_MICRO_STEPS.get(
        project.stage, ("Advance next production beat", 25)
    )
    prefix = "[AI YT]" if channel.slug == "ai_tech" else "[Ent YT]"
    extra = (
        " (Enforce zero visible text/logos in visuals)"
        if channel.enforce_text_free_visuals
        and project.stage in ("record", "edit", "qa")
        else ""
    )
    return {
        "title": f"{prefix} {project.title}: {action}",
        "notes": (
            f"Channel: {channel.name} | Stage: {STAGE_LABELS[project.stage]}{extra}"
        ),
        "pillar": "youtube",
        "priority_tier": "normal",
        "energy_required": "high"
        if project.stage in ("script", "record")
        else "medium",
        "estimated_min": est_min,
        "video_project_id": project.id,
    }
