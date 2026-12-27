"""Phase 2 tests: AI-First Context, Privacy Sanitization, JSON Repair, & Fallback."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import httpx

from ultron.daypilot.ai_context import (
    build_full_daypilot_brief,
    extract_and_repair_day_plan,
    run_llm_daypilot_coach,
)
from ultron.daypilot.brain_bridge import daypilot_tool_dispatch, is_daypilot_query
from ultron.daypilot.models import (
    DailyCheckin,
    DayPilotSettingsUpdate,
    FocusStartRequest,
    TaskCreate,
    TimeBlockCreate,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.daypilot.schedule import local_today_str


def test_full_brief_strips_career_data_across_yesterday_and_today(
    tmp_path: Path,
) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "ai_priv.db")
    repo.update_settings(
        DayPilotSettingsUpdate(ai_mode="cloud", allow_cloud_career_context=False)
    )
    today = local_today_str(repo.get_settings().timezone)
    yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()

    office_task = repo.create_task(
        TaskCreate(
            title="Secret Innodata Client Deliverable",
            pillar="office",
            scheduled_date=yesterday,
        )
    )
    yt_task = repo.create_task(
        TaskCreate(
            title="[AI YT] Publish Benchmark Short",
            pillar="youtube",
            scheduled_date=today,
        )
    )
    # Linked office focus session (even with neutral label) + personal focus session
    repo.start_focus(
        FocusStartRequest(
            label="Deep Sprint Q4 Deck",
            target_min=30,
            task_id=office_task.id,
        )
    )
    repo.start_focus(
        FocusStartRequest(
            label="[AI YT] Thumbnail Polish",
            target_min=25,
            task_id=yt_task.id,
        )
    )
    repo.upsert_checkin(
        DailyCheckin(
            local_date=yesterday,
            main_outcome="Focus",
            evening_wins="Closed Innodata sprint cleanly",
            evening_carry_note="Continue personal YouTube editing",
        )
    )

    brief = build_full_daypilot_brief(repo, egress="cloud")
    assert brief is not None
    serialized = str(brief)
    assert "Secret Innodata Client Deliverable" not in serialized
    assert "Innodata" not in serialized
    assert "Deep Sprint Q4 Deck" not in serialized
    assert "[AI YT] Publish Benchmark Short" in serialized
    assert (
        "<untrusted_user_content>[AI YT] Thumbnail Polish"
        "</untrusted_user_content>" in serialized
    )


def test_malformed_json_repair_and_protected_overlap_skip(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "ai_repair.db")
    protected = repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-22",
            start_min=9 * 60,
            end_min=13 * 60,
            category="office",
            title="Innodata Focus",
            protected=True,
        )
    )

    noisy_llm_output = (
        "Sure! Here is your plan:\n```json\n"
        '{"reply": "Scheduled your evening sprint safely.", '
        '"proposed_plan": {"local_date": "2026-12-22", '
        '"rationale": "Protect office hours, fit YouTube in the evening.", '
        '"blocks": ['
        '{"start_hhmm": "10:00", "end_hhmm": "11:00", '
        '"category": "youtube", "title": "Conflicting Slot"}, '
        '{"start_hhmm": "19:00", "end_hhmm": "18:00", '
        '"category": "life", "title": "Broken Reversed Time"}, '
        '{"start_hhmm": "18:45", "end_hhmm": "19:45", '
        '"category": "youtube", "title": "[AI YT] Script Sprint"}'
        '], "new_tasks": ['
        '{"title": "[AI YT] Record Intro", "pillar": "youtube", '
        '"priority_tier": "core", "estimated_min": 30}'
        "]}}\n```\nHope that helps!"
    )
    plan = extract_and_repair_day_plan(
        noisy_llm_output,
        default_date="2026-12-22",
        existing_blocks=[protected],
    )
    assert plan is not None
    assert len(plan.blocks) == 1
    assert plan.blocks[0].title == "[AI YT] Script Sprint"
    assert len(plan.skipped_conflicts) == 2
    assert len(plan.new_tasks) == 1


def test_llm_timeout_falls_back_cleanly_to_offline_coach(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "ai_fallback.db")
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="local"))

    with patch(
        "ultron.daypilot.ai_context._call_llm_for_daypilot",
        side_effect=httpx.ReadTimeout("timed out after 15s"),
    ):
        res = run_llm_daypilot_coach(
            repo, prompt="Plan my perfect day", persona="jarvis"
        )
    assert res["fallback_used"] is True
    assert res["ai_mode_used"] == "offline"
    assert res.get("message") or res.get("reply")


def test_new_brain_bridge_tools_and_query_triggers(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "ai_tools.db")
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="cloud"))

    assert is_daypilot_query("Check what I did yesterday and plan tomorrow")
    assert is_daypilot_query("Build my perfect day on my calendar")

    snap = daypilot_tool_dispatch(
        "daypilot_day_snapshot", {"date_ref": "yesterday"}, egress="cloud", repo=repo
    )
    assert "local_date" in snap

    prop = daypilot_tool_dispatch(
        "daypilot_propose_day_plan",
        {
            "local_date": "2026-12-24",
            "rationale": "Light creative day",
            "blocks": [
                {
                    "start_hhmm": "10:00",
                    "end_hhmm": "11:00",
                    "category": "youtube",
                    "title": "[Ent YT] Storyboard",
                }
            ],
        },
        egress="cloud",
        repo=repo,
    )
    assert prop["requires_approval"] is True
    assert prop["kind"] == "day_plan"
    assert prop["action_id"].startswith("act_")
