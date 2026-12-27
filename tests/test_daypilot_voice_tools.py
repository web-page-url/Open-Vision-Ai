"""Tests for Plan 14 Phase 1.1: Voice-First DayPilot Execution & Fast-Paths."""

from __future__ import annotations

import time
from pathlib import Path

from ultron.daypilot.brain_bridge import (
    apply_last_voice_undo,
    daypilot_tool_dispatch,
    detect_deterministic_voice_shortcut,
)
from ultron.daypilot.models import TaskCreate, TimeBlockCreate
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.daypilot.schedule import local_today_str


def _make_repo(tmp_path: Path) -> SQLiteDayPilotRepo:
    return SQLiteDayPilotRepo(tmp_path / "daypilot.db")


def test_fast_path_focus_control_and_whats_next(tmp_path: Path) -> None:
    repo = _make_repo(tmp_path)
    today = local_today_str(repo.get_settings().timezone)
    repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=23 * 60,
            end_min=23 * 60 + 45,
            category="life",
            title="Plan 14 Implementation",
        )
    )

    t0 = time.perf_counter()
    nxt = detect_deterministic_voice_shortcut("what's next today?", repo=repo)
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert nxt is not None and nxt["immediate"] is True
    assert "Plan 14 Implementation" in nxt["spoken"]
    assert elapsed_ms < 150

    start = daypilot_tool_dispatch(
        "daypilot_focus_control",
        {"action": "start", "duration_min": 30, "label": "Deep Work"},
        repo=repo,
    )
    assert start["ok"] is True and start["status"] == "running"

    paused = detect_deterministic_voice_shortcut("pause my focus timer", repo=repo)
    assert paused is not None and paused["immediate"] is True
    assert "paused" in paused["spoken"]

    resumed = detect_deterministic_voice_shortcut("resume focus sprint", repo=repo)
    assert resumed is not None and "running" in resumed["spoken"]

    done = detect_deterministic_voice_shortcut("finish focus timer", repo=repo)
    assert done is not None and "completed" in done["spoken"]


def test_complete_task_ambiguous_privacy_and_undo(tmp_path: Path) -> None:
    repo = _make_repo(tmp_path)
    today = local_today_str(repo.get_settings().timezone)
    t1 = repo.create_task(
        TaskCreate(title="Write launch blog post", pillar="life", scheduled_date=today)
    )
    repo.create_task(
        TaskCreate(title="Write launch tweet", pillar="life", scheduled_date=today)
    )
    repo.create_task(
        TaskCreate(
            title="Secret office roadmap",
            pillar="office",
            career_restricted=True,
            scheduled_date=today,
        )
    )

    # Ambiguous substring rejected
    amb = daypilot_tool_dispatch(
        "daypilot_complete_task", {"task_id_or_title": "Write launch"}, repo=repo
    )
    assert amb["ok"] is False and amb.get("ambiguous") is True

    # Career-restricted task hidden on cloud egress
    hidden = daypilot_tool_dispatch(
        "daypilot_complete_task",
        {"task_id_or_title": "Secret office roadmap"},
        egress="cloud",
        repo=repo,
    )
    assert hidden["ok"] is False

    # Unambiguous completion succeeds + undo restores status
    ok = daypilot_tool_dispatch(
        "daypilot_complete_task",
        {"task_id_or_title": "Write launch blog post"},
        repo=repo,
    )
    assert ok["ok"] is True and ok["task_id"] == t1.id
    assert next(t for t in repo.list_tasks() if t.id == t1.id).status == "done"

    undone = apply_last_voice_undo(repo=repo)
    assert undone["undone"] is True
    assert next(t for t in repo.list_tasks() if t.id == t1.id).status == "todo"


def test_quick_reschedule_overlap_and_undo(tmp_path: Path) -> None:
    repo = _make_repo(tmp_path)
    today = local_today_str(repo.get_settings().timezone)
    b1 = repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=10 * 60,
            end_min=11 * 60,
            category="life",
            title="Architecture Review",
        )
    )
    repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=12 * 60,
            end_min=13 * 60,
            category="buffer",
            title="Lunch Break",
        )
    )

    # Shifting into Lunch Break reports conflict + free slots
    conflict = daypilot_tool_dispatch(
        "daypilot_quick_reschedule",
        {"block_id_or_title": "Architecture Review", "new_start_hhmm": "12:00"},
        repo=repo,
    )
    assert conflict["ok"] is False and "conflict" in conflict

    # Clean shift by +30 min succeeds and supports undo
    moved = daypilot_tool_dispatch(
        "daypilot_quick_reschedule",
        {"block_id_or_title": "Architecture Review", "shift_minutes": 30},
        repo=repo,
    )
    assert moved["ok"] is True and moved["start"] == "10:30" and moved["end"] == "11:30"

    undone = apply_last_voice_undo(repo=repo)
    assert undone["undone"] is True
    restored = next(b for b in repo.list_blocks(local_date=today) if b.id == b1.id)
    assert restored.start_min == 10 * 60 and restored.end_min == 11 * 60
