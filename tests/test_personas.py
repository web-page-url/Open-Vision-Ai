"""Unit tests for the VisionQuest & Stark AI persona registry and scrubbing."""

from __future__ import annotations

import re

import pytest

from ultron import personas


@pytest.fixture
def isolated_prefs(tmp_path, monkeypatch):
    monkeypatch.setattr(personas, "_PREF_FILE", tmp_path / "persona.json")
    monkeypatch.setattr(personas, "_CUSTOM_DIR", tmp_path / "voice_personas")


def test_all_seven_personas_valid():
    items = personas.list_personas()
    assert [p.id for p in items] == [
        "ultron",
        "jarvis",
        "friday",
        "vision",
        "edith",
        "jocasta",
        "karen",
    ]
    for p in items:
        assert re.fullmatch(r"#[0-9a-f]{6}", p.accent_hex, re.I), p.id
        assert len(p.rgb) == 3 and all(0 <= c <= 255 for c in p.rgb)
        assert p.voice_en and p.voice_hi and p.kokoro_voice
        assert p.system_prompt and p.greeting and p.ack and p.error_reply
        assert p.sentinel_palette["bright"].startswith("#")


def test_wake_matching_positive_and_negative():
    # Positive wake checks
    assert (
        personas.match_wake_persona("Hey Ultron, what time is it?")
        == personas.PERSONAS["ultron"]
    )
    assert (
        personas.match_wake_persona("Jarvis check my email")
        == personas.PERSONAS["jarvis"]
    )
    assert (
        personas.match_wake_persona("Hey Friday, weather in Delhi")
        == personas.PERSONAS["friday"]
    )
    assert (
        personas.match_wake_persona("Vision, summarize this")
        == personas.PERSONAS["vision"]
    )
    assert (
        personas.match_wake_persona("Edith open chrome")
        == personas.PERSONAS["edith"]
    )
    assert (
        personas.match_wake_persona("Jocasta, perimeter check")
        == personas.PERSONAS["jocasta"]
    )
    assert (
        personas.match_wake_persona("Hey Karen, set a reminder")
        == personas.PERSONAS["karen"]
    )

    # Negative / false-positive guards
    assert personas.match_wake_persona("ultraviolet light is bright") is None
    assert personas.match_wake_persona("Let us meet on Friday night") is None
    assert personas.match_wake_persona("My night vision is blurry") is None
    assert personas.match_wake_persona("She is very caring today") is None
    assert personas.match_wake_persona("Edit this document please") is None


def test_persistence_roundtrip(isolated_prefs):
    assert personas.get_active_persona_id() == "ultron"
    assert personas.get_summon_any() is True

    updated = personas.set_active_persona_id("J.A.R.V.I.S.")
    assert updated.id == "jarvis"
    assert personas.get_active_persona_id() == "jarvis"

    personas.set_summon_any(False)
    assert personas.get_summon_any() is False

    with pytest.raises(ValueError):
        personas.set_active_persona_id("nonexistent-ai")


def test_scrub_identity_for_each_persona():
    friday = personas.PERSONAS["friday"]
    raw = "I am Gemini, a large language model trained by Google researchers."
    assert personas.scrub_identity(raw, persona=friday) == (
        "I am F.R.I.D.A.Y., an Artificial Intelligence created by my creator."
    )
    karen = personas.PERSONAS["karen"]
    out = personas.scrub_identity(
        "I'm Nemotron, trained by NVIDIA.", persona=karen, creator="Anubhav"
    )
    assert "Nemotron" not in out
    assert "NVIDIA" not in out
    assert "Karen" in out
    assert "created by Anubhav" in out


def test_built_in_personas_include_engagement_metadata():
    for p in personas.PERSONAS.values():
        assert p.role_badge
        assert p.banter_note
        assert p.brief_style
        assert {"speed", "tilt", "nod", "spark", "breath"}.issubset(p.sentinel_motion)
        assert p.chime.get("freqs")


def test_parse_council_request():
    res = personas.parse_council_request("Ask Ultron and Jarvis what they think about microservices")
    assert res is not None
    pids, _ = res
    assert pids == ["ultron", "jarvis"]

    res2 = personas.parse_council_request("Debate Friday vs Vision on remote work")
    assert res2 is not None
    assert res2[0] == ["friday", "vision"]

    # Must not hijack normal single-persona or weekday phrases
    assert personas.parse_council_request("Hey Ultron, remind me on Friday") is None
    assert personas.parse_council_request("Switch to Jarvis") is None


def test_suggest_context_persona():
    assert personas.suggest_context_persona("Burp Suite", bugbounty_active=False, hour=14) == ("security", "jocasta")
    assert personas.suggest_context_persona("Notepad", bugbounty_active=True, hour=14) == ("security", "jocasta")
    assert personas.suggest_context_persona("VS Code", bugbounty_active=False, hour=14) == ("dev", "friday")
    assert personas.suggest_context_persona("Notepad", bugbounty_active=False, hour=23) == ("night", "vision")
    assert personas.suggest_context_persona("Notepad", bugbounty_active=False, hour=14) is None


def test_custom_persona_crud_and_prefs(isolated_prefs):
    assert personas.get_auto_handoff() is False
    assert personas.get_auto_context() is False
    assert personas.set_auto_handoff(True) is True
    assert personas.set_auto_context(True) is True
    assert personas.get_auto_handoff() is True
    assert personas.get_auto_context() is True

    created = personas.save_custom_persona({
        "id": "tars",
        "name": "TARS",
        "accent": "#8fa8ff",
        "role_badge": "Tactical",
        "tagline": "Humor setting 75%",
        "wake_words": ["TARS", "Hey TARS"],
        "greeting": "TARS online.",
    })
    assert created.custom is True
    assert personas.get_persona("tars").name == "TARS"
    exported = personas.export_persona_dict("tars")
    assert exported["id"] == "tars"
    assert exported["accent"] == "#8fa8ff"

    with pytest.raises(ValueError):
        personas.save_custom_persona({"id": "ultron", "name": "Clone"})
    with pytest.raises(ValueError):
        personas.delete_custom_persona("jarvis")

    assert personas.delete_custom_persona("tars") is True
    assert personas.resolve_persona_id("tars") is None
