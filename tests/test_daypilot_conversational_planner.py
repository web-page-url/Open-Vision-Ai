"""Tests for Plan 15: Conversational Voice & Chat DayPilot Planner."""

from __future__ import annotations

from pathlib import Path

import pytest

from ultron.daypilot.brain_bridge import (
    apply_last_voice_undo,
    daypilot_tool_dispatch,
    detect_deterministic_voice_shortcut,
    is_daypilot_query,
    record_voice_undo,
)
from ultron.daypilot.models import TaskCreate, TimeBlockCreate
from ultron.daypilot.nl_time import (
    parse_natural_date,
    parse_natural_time,
    parse_natural_time_range,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.daypilot.schedule import local_today_str


def test_natural_date_and_time_parsing() -> None:
    assert parse_natural_time("6 PM") == 18 * 60
    assert parse_natural_time("6:30 pm") == 18 * 60 + 30
    assert parse_natural_time("12 am") == 0
    assert parse_natural_time("noon") == 12 * 60
    assert parse_natural_time("09:15") == 9 * 60 + 15

    assert parse_natural_time_range("6", end_time="7 PM") == (18 * 60, 19 * 60)
    assert parse_natural_time_range("2:30 pm", duration_min=45) == (
        14 * 60 + 30,
        15 * 60 + 15,
    )
    assert parse_natural_date("2026-12-28") == "2026-12-28"
    with pytest.raises(ValueError):
        parse_natural_time("25:00")


def test_calendar_qa_and_prepare_best_day_shortcuts(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    today = local_today_str(repo.get_settings().timezone)
    repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=9 * 60,
            end_min=10 * 60,
            category="commitment",
            title="Morning Standup",
            protected=True,
        )
    )
    repo.create_task(
        TaskCreate(
            title="Finish Plan 15 Voice Planner",
            pillar="life",
            priority_tier="frog",
            is_frog=True,
            scheduled_date=today,
            estimated_min=60,
        )
    )

    assert is_daypilot_query("Okay prepare my best day") is True
    assert is_daypilot_query("What is in my calendar today?") is True
    assert is_daypilot_query("Add gym at 6 PM to my calendar") is True

    # 1. Calendar Q&A works deterministically even with default ai_mode='offline'
    cal = detect_deterministic_voice_shortcut(
        "What is in my calendar today?", repo=repo
    )
    assert cal is not None and cal["immediate"] is True
    assert "Morning Standup" in cal["spoken"]

    # 2. "Prepare my best day" builds a conflict-free plan & applies cleanly
    best = detect_deterministic_voice_shortcut("Okay, prepare my best day", repo=repo)
    assert best is not None and best["kind"] == "day_plan"
    assert best["action_id"]
    applied = repo.apply_day_plan(best["action_id"])
    assert applied.get("applied") is True or applied.get("result") is not None
    blocks = repo.list_blocks(local_date=today)
    assert len(blocks) >= 2
    assert any("Finish Plan 15" in b.title for b in blocks)


def test_universal_add_item_all_targets_overlap_and_undo(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    today = local_today_str(repo.get_settings().timezone)

    # 1. Add calendar_block with natural time
    blk_res = daypilot_tool_dispatch(
        "daypilot_add_item",
        {
            "target": "calendar_block",
            "title": "Gym Workout",
            "date": today,
            "start_time": "6 PM",
            "end_time": "7 PM",
        },
        repo=repo,
    )
    assert blk_res["requires_approval"] is True
    applied_blk = repo.apply_pending_action(blk_res["action_id"])
    created_id = applied_blk.result["block"]["id"]
    assert any(b.title == "Gym Workout" for b in repo.list_blocks(local_date=today))

    # 2. Overlapping block rejected with suggested free slots
    overlap = daypilot_tool_dispatch(
        "daypilot_add_item",
        {
            "target": "calendar_block",
            "title": "Conflict Meeting",
            "date": today,
            "start_time": "6:30 PM",
            "duration_min": 30,
        },
        repo=repo,
    )
    assert overlap["ok"] is False and "conflict" in overlap
    assert len(overlap["suggested_free_slots"]) >= 1

    # 3. Undo newly created block
    record_voice_undo(
        {"kind": "created_block", "block_id": created_id, "title": "Gym Workout"}
    )
    undone = apply_last_voice_undo(repo=repo)
    assert undone["undone"] is True
    assert not any(b.id == created_id for b in repo.list_blocks(local_date=today))

    # 4. Add task, commitment, goal, habit, video, learning
    for target, title in (
        ("task", "Review pull requests"),
        ("commitment", "Pay electricity bill"),
        ("goal", "Ship OpenUltron v2"),
        ("habit", "Read 20 pages"),
        ("video", "Local AI Voice OS Demo"),
        ("learning", "SQLite FTS5 ranking"),
    ):
        res = daypilot_tool_dispatch(
            "daypilot_add_item", {"target": target, "title": title}, repo=repo
        )
        assert res["requires_approval"] is True, target
        app = repo.apply_pending_action(res["action_id"])
        assert app.status == "applied", target

    assert any(t.title == "Review pull requests" for t in repo.list_tasks())
    assert any(c.title == "Pay electricity bill" for c in repo.list_commitments())
    assert any(g.title == "Ship OpenUltron v2" for g in repo.list_goals())
    assert any(h.title == "Read 20 pages" for h in repo.list_habits())
    assert any(v.title == "Local AI Voice OS Demo" for v in repo.list_videos())
    assert any(i.topic == "SQLite FTS5 ranking" for i in repo.list_learning())

    # 5. Remove task via daypilot_remove_item
    rem = daypilot_tool_dispatch(
        "daypilot_remove_item",
        {"target": "task", "id_or_title": "Review pull requests"},
        repo=repo,
    )
    assert rem["requires_approval"] is True
    repo.apply_pending_action(rem["action_id"])
    assert not any(t.title == "Review pull requests" for t in repo.list_tasks())
