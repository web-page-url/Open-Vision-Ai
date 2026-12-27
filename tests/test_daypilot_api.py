"""Phase 1 FastAPI integration tests for /v1/daypilot/* routes & CSRF guard."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.daypilot.repo import SQLiteDayPilotRepo, set_daypilot_repo
from ultron.server.daypilot_routes import daypilot_router


@pytest.fixture()
def client(tmp_path: Path):
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot_api.db")
    set_daypilot_repo(repo)
    app = FastAPI()
    app.include_router(daypilot_router)
    with TestClient(app, base_url="http://127.0.0.1:8000") as c:
        yield c
    set_daypilot_repo(None)


def test_daypilot_csrf_guard_blocks_foreign_origin(client: TestClient) -> None:
    res = client.get(
        "/v1/daypilot/today",
        headers={"Origin": "https://evil.example.com"},
    )
    assert res.status_code == 403


def test_daypilot_today_and_crud_flow(client: TestClient) -> None:
    # Seed demo data
    demo_res = client.post("/v1/daypilot/demo", json={"enabled": True})
    assert demo_res.status_code == 200
    assert demo_res.json()["seeded"]["tasks"] == 3

    # Read Today cockpit
    today_res = client.get("/v1/daypilot/today")
    assert today_res.status_code == 200
    body = today_res.json()
    assert body["sleep"]["minutes"] == 465
    assert body["settings"]["ai_mode"] == "offline"
    assert len(body["top3"]) == 3

    # Overlap rejection returns 409 with suggestions
    today_str = body["local_date"]
    clash = client.post(
        "/v1/daypilot/blocks",
        json={
            "local_date": today_str,
            "start_min": 550,
            "end_min": 610,
            "category": "youtube",
            "title": "Overlapping block",
        },
    )
    assert clash.status_code == 409
    assert clash.json()["detail"]["error"] == "overlap"
    assert len(clash.json()["detail"]["suggestions"]) >= 1

    # Push YouTube micro-step to Today
    yt = client.get("/v1/daypilot/youtube").json()
    vid_id = yt["projects"][0]["id"]
    pushed = client.post(f"/v1/daypilot/youtube/{vid_id}/push-step")
    assert pushed.status_code == 200
    assert pushed.json()["task"]["pillar"] == "youtube"

    # Focus session start & pause
    foc = client.post(
        "/v1/daypilot/focus/start",
        json={"label": "AI Short Script", "target_min": 25},
    )
    assert foc.status_code == 200
    assert foc.json()["focus"]["status"] == "running"

    paused = client.post("/v1/daypilot/focus/action", json={"action": "pause"})
    assert paused.status_code == 200
    assert paused.json()["focus"]["status"] == "paused"

    # Insights returns all 5 separate indicators
    ins = client.get("/v1/daypilot/insights")
    assert ins.status_code == 200
    assert len(ins.json()["indicators"]) == 5


def test_offline_coach_restart_and_weekly_planner(client: TestClient) -> None:
    client.post("/v1/daypilot/demo", json={"enabled": True})

    # 10-Minute Restart Protocol works 100% offline and proposes PendingAction
    r1 = client.post(
        "/v1/daypilot/coach",
        json={"playbook": "restart_10m", "persona": "ultron"},
    )
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["persona"] == "Ultron"
    assert len(body1["actions"]) == 1
    aid = body1["actions"][0]["action_id"]

    # Approving applies the focus timer idempotently
    ap1 = client.post("/v1/daypilot/actions/apply", json={"action_id": aid})
    assert ap1.status_code == 200
    assert ap1.json()["action"]["status"] == "applied"

    # Weekly Auto-Planner proposes 7-day schedule and skips overlaps cleanly
    r2 = client.post(
        "/v1/daypilot/coach",
        json={"playbook": "weekly_plan", "persona": "jarvis"},
    )
    assert r2.status_code == 200
    w_aid = r2.json()["actions"][0]["action_id"]
    ap2 = client.post("/v1/daypilot/actions/apply", json={"action_id": w_aid})
    assert ap2.status_code == 200
    assert ap2.json()["action"]["result"]["created_count"] > 0


def test_insights_exclude_career_and_new_crud_routes(client: TestClient) -> None:
    # Create an office task + youtube task
    client.post(
        "/v1/daypilot/tasks",
        json={
            "title": "Office secret",
            "pillar": "office",
            "scheduled_date": "2026-12-21",
        },
    )
    client.post(
        "/v1/daypilot/tasks",
        json={
            "title": "Public YT task",
            "pillar": "youtube",
            "scheduled_date": "2026-12-21",
        },
    )
    ins = client.get("/v1/daypilot/insights?days=14&exclude_career=true")
    assert ins.status_code == 200
    assert ins.json()["exclude_career"] is True
    assert len(ins.json()["indicators"]) == 5

    # Coach history & dismiss action
    c = client.post(
        "/v1/daypilot/coach",
        json={"playbook": "heavy_workday", "persona": "jocasta"},
    )
    assert c.status_code == 200
    aid = c.json()["actions"][0]["action_id"]
    dis = client.post(f"/v1/daypilot/actions/{aid}/dismiss")
    assert dis.status_code == 200
    assert dis.json()["action"]["status"] == "dismissed"

    hist = client.get("/v1/daypilot/coach/history")
    assert hist.status_code == 200
    assert len(hist.json()["messages"]) >= 1
    clr = client.delete("/v1/daypilot/coach/history")
    assert clr.status_code == 200

    # Distraction promote
    d = client.post(
        "/v1/daypilot/focus/distractions",
        json={"text": "Check domain renewal"},
    )
    did = d.json()["distraction"]["id"]
    prom = client.post(f"/v1/daypilot/focus/distractions/{did}/promote")
    assert prom.status_code == 200
    assert prom.json()["task"]["title"] == "Check domain renewal"

    # Reminders history endpoint
    rem_hist = client.get("/v1/daypilot/reminders")
    assert rem_hist.status_code == 200
    assert "reminders" in rem_hist.json()

    # Goal update/delete & Learning update/delete & YouTube delete
    g = client.post(
        "/v1/daypilot/goals",
        json={"area": "youtube_ai", "title": "Ship 10 Shorts", "metric_target": 10},
    )
    gid = g.json()["goal"]["id"]
    gp = client.patch(f"/v1/daypilot/goals/{gid}", json={"metric_current": 5})
    assert gp.status_code == 200 and gp.json()["goal"]["progress_pct"] == 50
    assert client.delete(f"/v1/daypilot/goals/{gid}").status_code == 200

    li = client.post(
        "/v1/daypilot/learning",
        json={"topic": "Whisper turbo", "source": "docs"},
    )
    lid = li.json()["learning"]["id"]
    lp = client.patch(f"/v1/daypilot/learning/{lid}", json={"status": "completed"})
    assert lp.status_code == 200 and lp.json()["learning"]["status"] == "completed"
    assert client.delete(f"/v1/daypilot/learning/{lid}").status_code == 200

    v = client.post(
        "/v1/daypilot/youtube",
        json={
            "channel_id": "ch_ai_tech",
            "title": "Temp Video",
            "format": "short",
            "stage": "idea",
        },
    )
    vid = v.json()["project"]["id"]
    assert client.delete(f"/v1/daypilot/youtube/{vid}").status_code == 200

    # Backup run + verify + restore
    assert client.post("/v1/daypilot/backup/run").status_code == 200
    assert client.post("/v1/daypilot/backup/verify").json()["verified"] is True
    rst = client.post("/v1/daypilot/backup/restore")
    assert rst.status_code == 200 and rst.json()["restored"] is True
