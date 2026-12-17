"""API, instant switching, regex, and stream scrubbing tests for multi-persona brain."""

from __future__ import annotations

import pytest

pytest.importorskip("fastapi")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from ultron import personas  # noqa: E402
from ultron.server import assistant_tools, ultron_brain  # noqa: E402


@pytest.fixture
def isolated_brain(tmp_path, monkeypatch):
    monkeypatch.setattr(personas, "_PREF_FILE", tmp_path / "persona.json")
    monkeypatch.setattr(assistant_tools, "memory_facts", lambda: [])
    ultron_brain._DRAFTS.clear()
    ultron_brain._FINAL.clear()
    return ultron_brain


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    return TestClient(app, base_url="http://127.0.0.1")


def test_personas_endpoints_and_events_sync(isolated_brain):
    client = _client()
    res = client.get("/v1/ultron/personas")
    assert res.status_code == 200
    body = res.json()
    assert body["active"] == "ultron"
    assert len(body["personas"]) == 7

    upd = client.post("/v1/ultron/persona", json={"id": "karen", "summon_any": False})
    assert upd.status_code == 200
    assert upd.json()["active"] == "karen"
    assert upd.json()["summon_any"] is False

    ev = client.get("/v1/ultron/events").json()
    assert ev["persona"] == "karen"
    assert ev["summon_any"] is False

    bad = client.post("/v1/ultron/persona", json={"id": "unknown"})
    assert bad.status_code == 400


def test_ask_and_yes_regex_across_personas(isolated_brain):
    assert (
        isolated_brain._ASK.sub("", "Hey Friday, weather in Delhi").strip()
        == "weather in Delhi"
    )
    assert (
        isolated_brain._ASK.sub("", "Ok Karen, check latest news").strip()
        == "latest news"
    )
    for yes in ("yes Jarvis", "send it Friday", "ok Karen", "haan bhej do"):
        assert isolated_brain._YES.match(yes), yes


def test_instant_switch_persona_emits_event_and_greeting(isolated_brain):
    client = _client()
    res = client.post(
        "/v1/ultron/reply/stream",
        json={
            "conversation_id": "voice",
            "messages": [{"role": "user", "content": "Switch to Friday"}],
            "events": True,
        },
    )
    assert res.status_code == 200
    assert personas.get_active_persona_id() == "friday"
    assert '{"type":"persona","id":"friday"}' in res.text
    assert "F.R.I.D.A.Y. online" in res.text


def test_stream_scrub_handles_split_model_tokens(isolated_brain, monkeypatch):
    personas.set_active_persona_id("jarvis")
    monkeypatch.setattr(isolated_brain, "_instant", lambda conv, said: None)
    monkeypatch.setattr(isolated_brain, "_prefetch", lambda conv, said: None)

    def split_chat_stream(_convo):
        for tok in ("I am ", "Nem", "otron, trained ", "by NVI", "DIA."):
            yield tok
        return {"content": "I am Nemotron, trained by NVIDIA."}

    monkeypatch.setattr(isolated_brain, "_chat_stream", split_chat_stream)
    out = "".join(
        isolated_brain.reply_stream(
            "t", [{"role": "user", "content": "who are you"}]
        )
    )
    assert "Nemotron" not in out
    assert "NVIDIA" not in out
    assert "J.A.R.V.I.S." in out


def test_local_only_flag_uses_local_stream(isolated_brain, monkeypatch):
    monkeypatch.setattr(isolated_brain, "_instant", lambda conv, said: None)
    monkeypatch.setattr(isolated_brain, "_prefetch", lambda conv, said: None)
    monkeypatch.setattr(
        isolated_brain,
        "_local",
        lambda convo: {"role": "assistant", "content": "Local answer from Ollama."},
    )
    out = "".join(
        isolated_brain.reply_stream(
            "t", [{"role": "user", "content": "hello"}], local_only=True
        )
    )
    assert "Local answer from Ollama." in out
