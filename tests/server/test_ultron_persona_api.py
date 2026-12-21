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
    monkeypatch.setattr(personas, "_CUSTOM_DIR", tmp_path / "voice_personas")
    monkeypatch.setattr(assistant_tools, "memory_facts", lambda: [])
    ultron_brain._refresh_persona_regexes()
    ultron_brain._DRAFTS.clear()
    ultron_brain._FINAL.clear()
    ultron_brain._PENDING_PROTOCOL.clear()
    ultron_brain._LAST_CONTEXT_BUCKET["bucket"] = ""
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

    def split_chat_stream(_convo, *_args, **_kwargs):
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
    monkeypatch.setattr(isolated_brain, "_prefetch", lambda *_args: None)

    def fake_local_stream(convo):
        yield "Local answer from Ollama."
        return {"role": "assistant", "content": "Local answer from Ollama."}

    monkeypatch.setattr(isolated_brain, "_local_stream", fake_local_stream)
    out = "".join(
        isolated_brain.reply_stream(
            "t", [{"role": "user", "content": "hello"}], local_only=True
        )
    )
    assert "Local answer from Ollama." in out


def test_council_debate_streams_distinct_speakers_and_restores_persona(
    isolated_brain, monkeypatch
):
    personas.set_active_persona_id("friday")

    def fake_chat_stream(convo, *_args, **_kwargs):
        sys_msg = convo[0]["content"]
        if "Ultron" in sys_msg:
            yield "I am Nemotron, and speed matters."
        else:
            yield "Indeed, sir, maintainability matters more."
        return {"role": "assistant", "content": ""}

    monkeypatch.setattr(isolated_brain, "_chat_stream", fake_chat_stream)
    events = list(
        isolated_brain.reply_events(
            "t",
            [
                {
                    "role": "user",
                    "content": (
                        "Ask Ultron and Jarvis what they think about microservices"
                    ),
                }
            ],
        )
    )
    persona_frames = [
        e for e in events if isinstance(e, dict) and e.get("type") == "persona"
    ]
    speaker_ends = [
        e for e in events if isinstance(e, dict) and e.get("type") == "speaker_end"
    ]
    council_frames = [
        e for e in events if isinstance(e, dict) and e.get("type") == "council"
    ]
    text = "".join(e for e in events if isinstance(e, str))

    assert len(council_frames) == 1
    assert council_frames[0]["ids"] == ["ultron", "jarvis"]
    assert [f["id"] for f in persona_frames] == ["ultron", "jarvis", "friday"]
    assert [e["id"] for e in speaker_ends] == ["ultron", "jarvis"]
    assert "Nemotron" not in text
    assert "Ultron" in text
    assert personas.get_active_persona_id() == "friday"


def test_voice_protocols_and_custom_persona_api(isolated_brain, monkeypatch):
    from ultron.server import sentinel_mode

    monkeypatch.setattr(sentinel_mode, "set_look", lambda v: v)
    client = _client()

    # Red alert protocol switches to Ultron and emits protocol event
    evs = list(
        isolated_brain.reply_events(
            "t", [{"role": "user", "content": "Activate red alert"}]
        )
    )
    assert any(
        isinstance(e, dict) and e == {"type": "protocol", "name": "red_alert"}
        for e in evs
    )
    assert personas.get_active_persona_id() == "ultron"

    # Import custom persona -> export -> switch -> delete
    imp = client.post(
        "/v1/ultron/personas/import",
        json={
            "id": "tars",
            "name": "TARS",
            "accent": "#8fa8ff",
            "tagline": "Humor setting 75%",
            "wake_words": ["TARS"],
        },
    )
    assert imp.status_code == 200
    assert any(p["id"] == "tars" for p in imp.json()["personas"])

    exp = client.get("/v1/ultron/personas/tars/export")
    assert exp.status_code == 200
    assert exp.json()["name"] == "TARS"

    sw = list(
        isolated_brain.reply_events(
            "t", [{"role": "user", "content": "Switch to TARS"}]
        )
    )
    assert any(
        isinstance(e, dict) and e.get("type") == "persona" and e.get("id") == "tars"
        for e in sw
    )
    assert personas.get_active_persona_id() == "tars"

    deleted = client.delete("/v1/ultron/personas/tars")
    assert deleted.status_code == 200
    assert personas.get_active_persona_id() == "ultron"


def test_auto_context_switches_on_bucket_transition(isolated_brain, monkeypatch):
    from ultron.server import app_tracker

    client = _client()
    client.post("/v1/ultron/persona", json={"auto_context": True, "auto_handoff": True})
    monkeypatch.setattr(app_tracker, "_current", "VS Code")
    ev1 = client.get("/v1/ultron/events").json()
    assert ev1["persona"] == "friday"
    assert ev1["auto_context"] is True
    assert ev1["auto_handoff"] is True

    # Manual override stays respected while still inside the same 'dev' context bucket
    client.post("/v1/ultron/persona", json={"id": "jarvis"})
    ev2 = client.get("/v1/ultron/events").json()
    assert ev2["persona"] == "jarvis"


def test_handoff_continues_turn_as_new_persona(isolated_brain, monkeypatch):
    personas.set_active_persona_id("jarvis")
    personas.set_auto_handoff(True)
    rounds = {"n": 0}

    def fake_chat_stream(convo, *_args, **_kwargs):
        rounds["n"] += 1
        if rounds["n"] == 1:
            yield "Transferring perimeter review to Jocasta. "
            return {
                "role": "assistant",
                "content": "Transferring perimeter review to Jocasta.",
                "tool_calls": [
                    {
                        "id": "c1",
                        "type": "function",
                        "function": {
                            "name": "switch_persona",
                            "arguments": '{"persona": "jocasta", "handoff": true}',
                        },
                    }
                ],
            }
        assert "Jocasta" in convo[0]["content"]
        yield "Jocasta here. Perimeter scope looks clean."
        return {
            "role": "assistant",
            "content": "Jocasta here. Perimeter scope looks clean.",
        }

    monkeypatch.setattr(isolated_brain, "_chat_stream", fake_chat_stream)
    events = list(
        isolated_brain.reply_events(
            "t", [{"role": "user", "content": "Check my bug bounty perimeter"}]
        )
    )
    assert any(
        isinstance(e, dict) and e == {"type": "persona", "id": "jocasta"}
        for e in events
    )
    text = "".join(e for e in events if isinstance(e, str))
    assert "Jocasta here. Perimeter scope looks clean." in text
    assert personas.get_active_persona_id() == "jocasta"
