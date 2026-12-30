"""Unit tests for Plan 22: VRAM Fit Advisor, Ollama pull, and Morning Brief."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.daypilot.briefings import build_unified_morning_brief
from ultron.daypilot.models import TaskCreate, TimeBlockCreate
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.server import daypilot_routes, local_models, ultron_brain


def test_vram_fit_advisor_classifications():
    assert local_models.compute_vram_fit(2.0, 8.0) == "fits"
    assert local_models.compute_vram_fit(7.0, 8.0) == "tight"
    assert local_models.compute_vram_fit(9.5, 8.0) == "too_large"
    assert local_models.compute_vram_fit(2.0, None) == "unknown"

    recs = local_models.get_recommended_models({"qwen3.5:2b"}, 8.0)
    by_name = {r["name"]: r for r in recs}
    assert by_name["qwen3.5:2b"]["installed"] is True
    assert by_name["qwen3.5:2b"]["fit"] == "fits"
    assert by_name["qwen2.5:14b"]["installed"] is False
    assert by_name["qwen2.5:14b"]["fit"] == "too_large"


def test_pull_endpoint_validation_offline_conflict_and_stream(
    monkeypatch: pytest.MonkeyPatch,
):
    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    client = TestClient(app)
    headers = {"host": "127.0.0.1:8000", "content-type": "application/json"}

    # Invalid model name -> 400
    r_bad = client.post(
        "/v1/ultron/local-model/pull", json={"model": "../bad"}, headers=headers
    )
    assert r_bad.status_code == 400

    # Offline Ollama -> 503
    monkeypatch.setattr(
        local_models,
        "list_ollama_models",
        lambda host=None, active_model="": {
            "ollama_running": False,
            "ollama_url": "http://localhost:11434",
            "models": [],
            "embedding_models": [],
        },
    )
    r_off = client.post(
        "/v1/ultron/local-model/pull", json={"model": "llama3.2:3b"}, headers=headers
    )
    assert r_off.status_code == 503

    # Running Ollama -> concurrent pull lock returns 409
    monkeypatch.setattr(
        local_models,
        "list_ollama_models",
        lambda host=None, active_model="": {
            "ollama_running": True,
            "ollama_url": "http://localhost:11434",
            "models": [],
            "embedding_models": [],
        },
    )
    assert local_models.acquire_pull_slot("qwen2.5:7b") is None
    try:
        r_busy = client.post(
            "/v1/ultron/local-model/pull",
            json={"model": "llama3.2:3b"},
            headers=headers,
        )
        assert r_busy.status_code == 409
    finally:
        local_models.release_pull_slot()

    # Streaming NDJSON success
    monkeypatch.setattr(
        local_models,
        "stream_ollama_pull",
        lambda host, model: iter(
            [
                {"status": "pulling manifest", "percent": 0, "done": False},
                {
                    "status": "downloading",
                    "completed": 50,
                    "total": 100,
                    "percent": 50,
                    "done": False,
                },
                {"status": "success", "percent": 100, "done": True},
            ]
        ),
    )
    r_ok = client.post(
        "/v1/ultron/local-model/pull", json={"model": "llama3.2:3b"}, headers=headers
    )
    assert r_ok.status_code == 200
    events = [json.loads(line) for line in r_ok.text.splitlines() if line.strip()]
    assert len(events) == 3
    assert events[-1]["done"] is True
    assert events[-1]["percent"] == 100
    # Pull slot must be released after completion
    assert local_models.acquire_pull_slot("check") is None
    local_models.release_pull_slot()


def test_local_models_endpoint_includes_gpu_and_recommended(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(
        local_models,
        "list_ollama_models",
        lambda host=None, active_model="": {
            "ollama_running": True,
            "ollama_url": "http://localhost:11434",
            "models": [{"name": "qwen3.5:2b", "parameter_size": "2B"}],
            "embedding_models": [],
        },
    )
    monkeypatch.setattr(
        local_models,
        "detect_gpu_vram",
        lambda force=False: {"total_gb": 8.0, "free_gb": 6.2},
    )
    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    client = TestClient(app)
    r = client.get("/v1/ultron/local-models", headers={"host": "127.0.0.1:8000"})
    assert r.status_code == 200
    body = r.json()
    assert body["gpu_vram_total_gb"] == 8.0
    assert body["gpu_vram_free_gb"] == 6.2
    assert isinstance(body["recommended_models"], list)
    assert len(body["recommended_models"]) >= 5


def test_unified_morning_brief_empty_and_populated(tmp_path: Path):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    now = datetime(2026, 12, 30, 8, 30, tzinfo=ZoneInfo("Asia/Kolkata"))

    empty = build_unified_morning_brief(repo, now_local=now)
    assert empty["greeting"] == "Good morning"
    assert empty["open_tasks_count"] == 0
    assert "clear today" in empty["spoken"].lower()

    repo.create_task(
        TaskCreate(
            title="Ship Plan 22 release",
            pillar="youtube",
            priority_tier="frog",
            scheduled_date="2026-12-30",
        )
    )
    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-30",
            start_min=10 * 60,
            end_min=10 * 60 + 30,
            title="Team Sync",
            category="office",
            ics_uid="evt-team-sync-1",
        )
    )
    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-30",
            start_min=11 * 60,
            end_min=12 * 60 + 30,
            title="Deep Work Sprint",
            category="youtube",
        )
    )

    populated = build_unified_morning_brief(repo, now_local=now)
    assert populated["open_tasks_count"] == 1
    assert len(populated["meetings"]) == 1
    assert populated["meetings"][0]["title"] == "Team Sync"
    assert len(populated["focus_blocks"]) == 1
    assert "Team Sync" in populated["spoken"]
    assert "Deep Work Sprint" in populated["spoken"]
    assert len(populated["spoken"].split()) <= 85


def test_morning_brief_http_route_and_voice_fast_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    monkeypatch.setattr(daypilot_routes, "get_daypilot_repo", lambda: repo)

    app = FastAPI()
    app.include_router(daypilot_routes.daypilot_router)
    client = TestClient(app)
    r = client.get("/v1/daypilot/morning-brief", headers={"host": "127.0.0.1:8000"})
    assert r.status_code == 200
    assert "spoken" in r.json()

    monkeypatch.setattr(
        "ultron.daypilot.briefings.build_unified_morning_brief",
        lambda: {"spoken": "Good morning. Your top priority is Ship Plan 22."},
    )
    said = ultron_brain._instant("voice", "Give me my morning brief")
    assert said == "Good morning. Your top priority is Ship Plan 22."
    said2 = ultron_brain._instant("voice", "Good morning")
    assert said2 == "Good morning. Your top priority is Ship Plan 22."
