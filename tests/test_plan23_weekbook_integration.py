"""Unit tests for Plan 23: Weekbook wellness, habit matrix, and Vision cover."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.daypilot.models import (
    DayPilotSettingsUpdate,
    GoalCreate,
    HabitCreate,
    HabitLogCreate,
    WellnessUpdate,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.server import daypilot_routes, ultron_brain


def test_wellness_upsert_clamping_and_mood_clear(tmp_path: Path):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")

    # Fresh day upsert (no pre-existing row in dp_daily_checkins)
    c1 = repo.update_wellness(
        WellnessUpdate(local_date="2026-12-31", hydration_delta=2, mood="good")
    )
    assert c1.hydration_glasses == 2
    assert c1.mood == "good"

    # Clamping upper bound at 16 and lower bound at 0
    c2 = repo.update_wellness(
        WellnessUpdate(local_date="2026-12-31", hydration_glasses=16)
    )
    assert c2.hydration_glasses == 16
    c3 = repo.update_wellness(
        WellnessUpdate(local_date="2026-12-31", hydration_delta=5)
    )
    assert c3.hydration_glasses == 16

    # Clear mood cleanly without losing hydration
    c4 = repo.update_wellness(
        WellnessUpdate(local_date="2026-12-31", clear_mood=True)
    )
    assert c4.mood is None
    assert c4.hydration_glasses == 16


def test_settings_display_name_scenic_and_goal_cover(tmp_path: Path):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    s = repo.update_settings(
        DayPilotSettingsUpdate(display_name="Anubhav", show_scenic_backdrop=False)
    )
    assert s.display_name == "Anubhav"
    assert s.show_scenic_backdrop is False

    g = repo.create_goal(
        GoalCreate(
            area="youtube_ai",
            title="Publish 24 AI shorts",
            cover_image="film",
            milestones=["Draft first 4 hooks"],
        )
    )
    assert g.cover_image == "film"


def test_habit_unbloom_and_weekly_matrix_routes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    monkeypatch.setattr(daypilot_routes, "get_daypilot_repo", lambda: repo)
    h = repo.create_habit(HabitCreate(title="Morning walk"))
    repo.log_habit(
        HabitLogCreate(habit_id=h.id, local_date="2026-12-31", status="done")
    )

    app = FastAPI()
    app.include_router(daypilot_routes.daypilot_router)
    client = TestClient(app)
    headers = {"host": "127.0.0.1:8000", "content-type": "application/json"}

    r_wk = client.get("/v1/daypilot/habits/week?date=2026-12-31", headers=headers)
    assert r_wk.status_code == 200
    body = r_wk.json()
    assert len(body["dates"]) == 7
    assert body["logs"][h.id]["2026-12-31"] == "done"

    r_del = client.delete(
        f"/v1/daypilot/habits/{h.id}/log?local_date=2026-12-31", headers=headers
    )
    assert r_del.status_code == 200
    assert r_del.json()["deleted"] is True

    r_wk2 = client.get("/v1/daypilot/habits/week?date=2026-12-31", headers=headers)
    assert h.id not in r_wk2.json()["logs"]

    r_well = client.patch(
        "/v1/daypilot/wellness",
        json={"local_date": "2026-12-31", "hydration_delta": 3, "mood": "great"},
        headers=headers,
    )
    assert r_well.status_code == 200
    assert r_well.json()["checkin"]["hydration_glasses"] == 3
    assert r_well.json()["checkin"]["mood"] == "great"


def test_voice_fast_path_hydration_and_mood(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    monkeypatch.setattr("ultron.daypilot.repo.get_daypilot_repo", lambda: repo)

    r1 = ultron_brain._instant("voice", "I drank two glasses of water")
    assert r1 is not None
    assert "+2 glasses of water" in r1

    r2 = ultron_brain._instant("voice", "I'm feeling great today")
    assert r2 == "Checked in as great today."


def test_sleep_week_route_persists_and_returns_logs(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    monkeypatch.setattr(daypilot_routes, "get_daypilot_repo", lambda: repo)

    app = FastAPI()
    app.include_router(daypilot_routes.daypilot_router)
    client = TestClient(app)
    headers = {"host": "127.0.0.1:8000", "content-type": "application/json"}

    r_post = client.post(
        "/v1/daypilot/energy",
        json={"local_date": "2026-12-31", "sleep_min_actual": 450},
        headers=headers,
    )
    assert r_post.status_code == 200
    assert r_post.json()["energy"]["sleep_min_actual"] == 450

    r_wk = client.get("/v1/daypilot/sleep/week?date=2026-12-31", headers=headers)
    assert r_wk.status_code == 200
    body = r_wk.json()
    assert len(body["dates"]) == 7
    assert body["logs"]["2026-12-31"] == 450
