"""Unit tests for the VisionQuest & Stark AI persona registry and scrubbing."""

from __future__ import annotations

import re

import pytest

from ultron import personas


@pytest.fixture
def isolated_prefs(tmp_path, monkeypatch):
    monkeypatch.setattr(personas, "_PREF_FILE", tmp_path / "persona.json")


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
