"""Tests for Plan 14 Phase 1.2: Proactive Daily Briefings & Smart Check-Ins."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from ultron.daypilot.briefings import MAX_SPOKEN_WORDS, ack_briefing, get_due_briefing
from ultron.daypilot.models import FocusStartRequest, TaskCreate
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
