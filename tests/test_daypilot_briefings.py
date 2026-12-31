"""Tests for Plan 14 Phase 1.2: Proactive Daily Briefings & Smart Check-Ins."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from ultron.daypilot.briefings import MAX_SPOKEN_WORDS, ack_briefing, get_due_briefing
from ultron.daypilot.models import FocusStartRequest, TaskCreate, WellnessUpdate
from ultron.daypilot.repo import SQLiteDayPilotRepo


def test_morning_briefing_idempotent_and_word_budget(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    tz = ZoneInfo(repo.get_settings().timezone)
    morning = datetime(2026, 12, 27, 8, 30, tzinfo=tz)
    repo.create_task(
        TaskCreate(
            title="Ship Plan 14 Phase 1", pillar="life", scheduled_date="2026-12-27"
        )
    )

    due = get_due_briefing(repo, now_local=morning)
    assert due is not None and due["kind"] == "morning"
    assert len(due["spoken_text"].split()) <= MAX_SPOKEN_WORDS

    ack_briefing(repo, due["id"], status="spoken")
    assert get_due_briefing(repo, now_local=morning) is None


def test_quiet_hours_and_active_focus_suppress_briefings(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    tz = ZoneInfo(repo.get_settings().timezone)

    # 02:00 AM is inside default quiet/sleep hours
    late_night = datetime(2026, 12, 27, 2, 0, tzinfo=tz)
    assert get_due_briefing(repo, now_local=late_night) is None

    # Active focus sprint suppresses morning briefing
    repo.start_focus(FocusStartRequest(label="Deep Coding", target_min=45))
    morning = datetime(2026, 12, 27, 8, 30, tzinfo=tz)
    assert get_due_briefing(repo, now_local=morning) is None


def test_eod_briefing_and_snooze(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    tz = ZoneInfo(repo.get_settings().timezone)
    eod_time = datetime(2026, 12, 27, 22, 0, tzinfo=tz)

    due = get_due_briefing(repo, now_local=eod_time)
    assert due is not None and due["kind"] == "eod"
    assert len(due["spoken_text"].split()) <= MAX_SPOKEN_WORDS

    ack_briefing(
        repo,
        due["id"],
        status="snoozed",
        snooze_min=30,
        now_utc=eod_time.astimezone(ZoneInfo("UTC")),
    )
    assert get_due_briefing(repo, now_local=eod_time) is None


def test_afternoon_hydration_nudge_and_suppression(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    tz = ZoneInfo(repo.get_settings().timezone)
    afternoon = datetime(2026, 12, 27, 14, 30, tzinfo=tz)

    # Default hydration is 0/8 -> fires afternoon hydration nudge
    due = get_due_briefing(repo, now_local=afternoon)
    assert due is not None and due["kind"] == "hydration"
    assert len(due["spoken_text"].split()) <= MAX_SPOKEN_WORDS

    # Idempotent after ack
    ack_briefing(repo, due["id"], status="spoken")
    assert get_due_briefing(repo, now_local=afternoon) is None

    # Suppressed when already hydrated (>= 4 glasses) on a fresh day
    next_day = datetime(2026, 12, 28, 15, 0, tzinfo=tz)
    repo.update_wellness(
        WellnessUpdate(local_date="2026-12-28", hydration_glasses=5)
    )
    assert get_due_briefing(repo, now_local=next_day) is None


def test_sleep_wind_down_nudge_idempotent(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    tz = ZoneInfo(repo.get_settings().timezone)
    # Handle EOD first, then check wind-down 15m before 22:30 bedtime
    eod_time = datetime(2026, 12, 27, 21, 0, tzinfo=tz)
    eod = get_due_briefing(repo, now_local=eod_time)
    assert eod is not None and eod["kind"] == "eod"
    ack_briefing(repo, eod["id"], status="dismissed")

    wind_down_time = datetime(2026, 12, 27, 22, 15, tzinfo=tz)
    wd = get_due_briefing(repo, now_local=wind_down_time)
    assert wd is not None and wd["kind"] == "wind_down"
    assert len(wd["spoken_text"].split()) <= MAX_SPOKEN_WORDS

    ack_briefing(repo, wd["id"], status="dismissed")
    assert get_due_briefing(repo, now_local=wind_down_time) is None
