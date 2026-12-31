"""Plan 25 tests: TimeBlock.completed persistence, checkins history, habit deletion, and Voice <-> Journal/Agenda fast-path."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.daypilot.ai_context import run_llm_daypilot_coach
from ultron.daypilot.models import (
    DailyCheckin,
    HabitCreate,
    HabitLogCreate,
    TimeBlockCreate,
    TimeBlockUpdate,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.daypilot.schedule import local_today_str
from ultron.server import daypilot_routes


def _make_repo(tmp_path: Path) -> SQLiteDayPilotRepo:
    return SQLiteDayPilotRepo(tmp_path / "daypilot_plan25.db")


def test_timeblock_completed_persists_in_sqlite(tmp_path: Path) -> None:
    repo = _make_repo(tmp_path)
    blk = repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-31",
            start_min=9 * 60,
            end_min=10 * 60,
            category="office",
            title="Deep Work Block",
        )
    )
    assert blk.completed is False

    updated = repo.update_block(blk.id, TimeBlockUpdate(completed=True))
    assert updated.completed is True

    reloaded = repo.list_blocks(local_date="2026-12-31")
    assert len(reloaded) == 1
    assert reloaded[0].completed is True

    # Moving date preserves completed state
    moved = repo.update_block(blk.id, TimeBlockUpdate(local_date="2027-01-01"))
    assert moved.local_date == "2027-01-01"
    assert moved.completed is True


def test_routes_habit_delete_and_checkins_history(tmp_path: Path, monkeypatch) -> None:
    repo = _make_repo(tmp_path)
    monkeypatch.setattr(daypilot_routes, "get_daypilot_repo", lambda: repo)

    app = FastAPI()
    app.include_router(daypilot_routes.daypilot_router)
    client = TestClient(app, base_url="http://127.0.0.1:8000")

    # Habit create + log + delete
    h = repo.create_habit(HabitCreate(title="Morning stretch"))
    repo.log_habit(HabitLogCreate(habit_id=h.id, local_date="2026-12-31", status="done"))
    del_res = client.delete(f"/v1/daypilot/habits/{h.id}")
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True
    assert repo.list_habits() == []
    assert repo.list_habit_logs() == []

    # Checkins history
    repo.upsert_checkin(
        DailyCheckin(
            local_date="2026-12-30",
            main_outcome="Ship Sanctuary",
            why="Great progress",
        )
    )
    repo.upsert_checkin(
        DailyCheckin(
            local_date="2026-12-31",
            main_outcome="Ship Plan 25",
            why="Steady focus",
        )
    )
    chk_res = client.get("/v1/daypilot/checkins?start_date=2026-12-31")
    assert chk_res.status_code == 200
    rows = chk_res.json()["checkins"]
    assert len(rows) == 1
    assert rows[0]["local_date"] == "2026-12-31"
    assert rows[0]["main_outcome"] == "Ship Plan 25"


def test_voice_fast_path_journal_top3_and_agenda_moves(tmp_path: Path) -> None:
    repo = _make_repo(tmp_path)
    today = local_today_str(repo.get_settings().timezone)

    # 1. Add Top 3 Must-Do
    r1 = run_llm_daypilot_coach(repo, prompt="Top 3: Deploy release build")
    assert "Top 3 must-dos (1/3)" in r1["reply"]
    tasks = [t for t in repo.list_tasks() if t.scheduled_date == today]
    assert len(tasks) == 1
    assert tasks[0].is_frog is True
    assert tasks[0].priority_tier == "frog"

    # 2. Append Journal Notes (never overwrites)
    r2a = run_llm_daypilot_coach(repo, prompt="Journal: Morning deep work went great")
    assert "Saved to today's journal" in r2a["reply"]
    r2b = run_llm_daypilot_coach(repo, prompt="Add to my journal: Afternoon walk cleared my head")
    assert "Saved to today's journal" in r2b["reply"]
    chk = repo.get_checkin(today)
    assert "Morning deep work went great" in chk.why
    assert "Afternoon walk cleared my head" in chk.why

    # 3. Main Focus & Win
    run_llm_daypilot_coach(repo, prompt="Main focus: Finish Plan 25 cleanly")
    run_llm_daypilot_coach(repo, prompt="Today's win: All tests green")
    chk = repo.get_checkin(today)
    assert chk.main_outcome == "Finish Plan 25 cleanly"
    assert "All tests green" in chk.evening_wins

    # 4. Mark task done
    r4 = run_llm_daypilot_coach(repo, prompt="Mark Deploy release build done")
    assert "Marked 'Deploy release build' as done" in r4["reply"]
    assert repo.list_tasks()[0].status == "done"

    # 5. Move Agenda block to new time and to tomorrow
    blk = repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=14 * 60,
            end_min=15 * 60,
            category="youtube",
            title="Creator Sprint",
        )
    )
    r5a = run_llm_daypilot_coach(repo, prompt="Move Creator Sprint to 7:30 pm")
    assert "19:30" in r5a["reply"]
    moved = repo.list_blocks(local_date=today)[0]
    assert moved.start_min == 19 * 60 + 30
    assert moved.end_min == 20 * 60 + 30

    r5b = run_llm_daypilot_coach(repo, prompt="Move Creator Sprint to tomorrow")
    assert "Moved 'Creator Sprint' to" in r5b["reply"]
    assert repo.list_blocks(local_date=today) == []
