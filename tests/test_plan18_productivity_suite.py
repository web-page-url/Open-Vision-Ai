"""End-to-end backend tests for Plan 18 (Features #1-#9)."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from ultron.daypilot.brain_bridge import detect_deterministic_voice_shortcut
from ultron.daypilot.evening_debrief import (
    EveningDebriefRequest,
    complete_evening_debrief,
    get_debrief_snapshot,
)
from ultron.daypilot.external_sync import (
    export_outbound_blocks,
    parse_ics_to_external_events,
    validate_external_ics_url,
)
from ultron.daypilot.models import TaskCreate, TimeBlockCreate
from ultron.daypilot.rebalance import detect_nudges, propose_rebalance_today
from ultron.daypilot.repo import DayPilotRepo, SQLiteDayPilotRepo
from ultron.daypilot.weekly_review import apply_monday_carryover, build_weekly_review
from ultron.daypilot.youtube_pipeline import (
    YouTubePipelineRequest,
    generate_youtube_pipeline,
)
from ultron.desktop.spotlight_bar import parse_spotlight_stream_lines
from ultron.server.routines_engine import match_routine_trigger, run_routine


@pytest.fixture()
def dp_repo(tmp_path: Path) -> DayPilotRepo:
    return SQLiteDayPilotRepo(db_path=tmp_path / "daypilot_plan18.db")


def test_plan18_distraction_parking_voice_command(dp_repo: DayPilotRepo) -> None:
    res = detect_deterministic_voice_shortcut(
        "Park a distraction: reply to client email", repo=dp_repo
    )
    assert res is not None
    assert res["immediate"] is True
    assert res["kind"] == "distraction_parked"
    assert "reply to client email" in res["spoken"]


def test_plan18_evening_debrief_is_idempotent(dp_repo: DayPilotRepo) -> None:
    today = date.today().isoformat()
    t1 = dp_repo.create_task(
        TaskCreate(title="Finish API spec", pillar="office", scheduled_date=today)
    )
    t2 = dp_repo.create_task(
        TaskCreate(title="Record intro", pillar="youtube", scheduled_date=today)
    )

    snap = get_debrief_snapshot(dp_repo, local_date=today, mask_career=True)
    assert snap["unfinished_count"] == 2
    assert any(
        t["title"] == "[Career-restricted task]" for t in snap["unfinished_tasks"]
    )

    req = EveningDebriefRequest(
        local_date=today,
        completed_task_ids=[t1.id],
        rollover_all_unfinished=True,
        evening_wins="Shipped Plan 18",
        evening_carry_note="Start with video edit",
        draft_tomorrow_plan=True,
    )
    first = complete_evening_debrief(req, repo=dp_repo)
    assert first["ok"] is True
    assert t1.id in first["marked_done_ids"]
    assert len(first["rolled_over"]) == 1
    assert first["rolled_over"][0]["id"] == t2.id

    # Second run on same day must be idempotent (no duplicate rollover)
    second = complete_evening_debrief(req, repo=dp_repo)
    assert second["ok"] is True
    assert second["marked_done_ids"] == []
    assert second["rolled_over"] == []


def test_plan18_nudges_quiet_hours_and_rebalance(dp_repo: DayPilotRepo) -> None:
    today = date.today().isoformat()
    t1 = dp_repo.create_task(
        TaskCreate(
            title="Priority deliverable",
            pillar="office",
            priority_tier="frog",
            is_frog=True,
            scheduled_date=today,
            estimated_min=45,
        )
    )
    dp_repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=9 * 60,
            end_min=10 * 60,
            category="office",
            title="Morning block",
            protected=False,
            task_id=t1.id,
        )
    )

    # Quiet hours (23:30) must suppress nudges
    quiet = detect_nudges(dp_repo, local_date=today, now_min=23 * 60 + 30)
    assert quiet["quiet_hours"] is True
    assert quiet["nudges"] == []

    # Daytime (11:00) detects overrun (>= 15 min past 10:00)
    day_nudges = detect_nudges(dp_repo, local_date=today, now_min=11 * 60)
    assert day_nudges["quiet_hours"] is False
    assert any(n["kind"] == "block_overrun" for n in day_nudges["nudges"])

    # Rebalance packs unfinished task into open afternoon slot
    reb = propose_rebalance_today(dp_repo, local_date=today, now_min=11 * 60)
    assert reb["ok"] is True
    assert reb["action_id"] is not None
    assert len(reb["proposed_blocks"]) >= 1


def test_plan18_youtube_pipeline(dp_repo: DayPilotRepo) -> None:
    today = date.today().isoformat()
    res = generate_youtube_pipeline(
        YouTubePipelineRequest(
            title="Local AI OS Demo",
            channel_key="ai",
            target_date=today,
            script_min=45,
            record_min=45,
            edit_min=45,
        ),
        repo=dp_repo,
    )
    assert res["ok"] is True
    assert len(res["hooks"]) == 3
    assert len(res["outline_beats"]) == 5
    assert len(res["proposed_blocks"]) == 3
    assert res["action_id"] is not None


def test_plan18_weekly_review_and_monday_carryover(dp_repo: DayPilotRepo) -> None:
    today = date.today().isoformat()
    t_open = dp_repo.create_task(
        TaskCreate(
            title="Ship weekly newsletter",
            pillar="youtube",
            priority_tier="core",
            scheduled_date=today,
        )
    )
    review = build_weekly_review(dp_repo, end_date=today)
    assert "spoken_summary" in review and review["spoken_summary"]
    assert any(c["id"] == t_open.id for c in review["monday_carryover_candidates"])

    moved = apply_monday_carryover([t_open.id], repo=dp_repo)
    assert moved["ok"] is True
    assert moved["moved_count"] == 1


def test_plan18_external_sync_ssrf_and_privacy_filter(dp_repo: DayPilotRepo) -> None:
    # SSRF guard blocks http, localhost, and private IPs
    for bad in [
        "http://example.com/cal.ics",
        "https://localhost/cal.ics",
        "https://127.0.0.1/cal.ics",
        "https://192.168.1.10/cal.ics",
    ]:
        with pytest.raises(ValueError):
            validate_external_ics_url(bad)

    assert validate_external_ics_url(
        "https://calendar.google.com/basic.ics"
    ).startswith("https://")

    # Privacy filter strips office / career-restricted blocks from outbound export
    today = date.today().isoformat()
    dp_repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=10 * 60,
            end_min=11 * 60,
            category="office",
            title="Confidential Innodata Sync",
            protected=True,
        )
    )
    dp_repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=18 * 60,
            end_min=19 * 60,
            category="life",
            title="Gym",
            protected=False,
        )
    )
    outbound = export_outbound_blocks(
        dp_repo, start_date=today, end_date=today, include_office=False
    )
    assert len(outbound) == 1
    assert outbound[0]["title"] == "Gym"

    # ICS parsing
    sample_ics = (
        "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ext-1\nSUMMARY:Dentist\n"
        "DTSTART:20261228T150000Z\nDTEND:20261228T160000Z\nEND:VEVENT\nEND:VCALENDAR\n"
    )
    events = parse_ics_to_external_events(sample_ics)
    assert len(events) == 1
    assert events[0].title == "Dentist"
    assert events[0].start_min == 15 * 60


def test_plan18_custom_voice_macro_and_spotlight_parser() -> None:
    gym = match_routine_trigger("I'm heading to the gym")
    assert gym is not None
    assert gym.id == "gym-mode"
    dry = run_routine(gym, dry_run=True)
    assert dry["dry_run"] is True
    assert len(dry["steps"]) == 2

    raw = (
        "Added Gym to your calendar.\x1e"
        '{"type":"daypilot_action","action_id":"act_1","action_type":"create_block","title":"Gym"}\n'
    )
    parsed = parse_spotlight_stream_lines(raw)
    assert parsed.text == "Added Gym to your calendar."
    assert len(parsed.actions) == 1
    assert parsed.actions[0]["action_id"] == "act_1"
