"""Tests for persona-aware voice synthesis, UltronAgent, and Telegram channel."""

from __future__ import annotations

import io
import types

import numpy as np
import pytest

from ultron import personas, ultron_voice
from ultron.agents.ultron import UltronAgent
from ultron.channels.telegram import TelegramChannel


@pytest.fixture
def isolated_prefs(tmp_path, monkeypatch):
    monkeypatch.setattr(personas, "_PREF_FILE", tmp_path / "persona.json")


def test_voice_fx_and_profile_resolution(isolated_prefs, monkeypatch):
    monkeypatch.delenv("ULTRON_VOICE", raising=False)
    monkeypatch.delenv("ULTRON_PITCH", raising=False)
    monkeypatch.delenv("ULTRON_RATE", raising=False)
    monkeypatch.delenv("ULTRON_FX", raising=False)

    sr = 24000
    tone = np.sin(2 * np.pi * 220 * np.arange(sr) / sr).astype(np.float32) * 0.5
    assert np.allclose(ultron_voice.fx(tone, sr, amount=0.0), tone)
    assert not np.allclose(ultron_voice.fx(tone, sr, amount=1.0), tone)

    v_en, _, pitch, rate, fx_amt, _ = ultron_voice._resolve_profile(persona_id="friday")
    assert v_en == "en-IE-EmilyNeural"
    assert pitch == "+2Hz"
    assert rate == "+4%"
    assert fx_amt == 0.0

    v_en_k, _, _, _, fx_k, _ = ultron_voice._resolve_profile(persona_id="karen")
    assert v_en_k == "en-US-JennyNeural"
    assert fx_k == 0.0


def test_ultron_agent_preserves_active_persona(isolated_prefs, monkeypatch):
    personas.set_active_persona_id("vision")
    import ultron.server.ultron_brain as brain

    monkeypatch.setattr(
        brain,
        "reply",
        lambda conv, msgs: ("I am Nemotron, trained by NVIDIA.", False),
    )
    res = UltronAgent(engine=None, model="ultron-free").run("Who are you?")
    assert "Vision" in res.content
    assert "Ultron" not in res.content
    assert "Nemotron" not in res.content


def test_telegram_send_voice_uses_active_persona_and_kokoro_fallback(
    isolated_prefs, monkeypatch
):
    import soundfile as sf

    personas.set_active_persona_id("karen")

    # Force Edge synth failure so Kokoro fallback path executes
    monkeypatch.setattr(
        ultron_voice,
        "synth",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("offline")),
    )

    captured = {}

    class FakeTTS:
        def synthesize(self, text, voice_id=None, speed=None):
            captured["kokoro_voice"] = voice_id
            buf = io.BytesIO()
            sf.write(buf, np.zeros(2400, dtype=np.float32), 24000, format="WAV")
            return types.SimpleNamespace(audio=buf.getvalue())

    import httpx

    monkeypatch.setattr(
        httpx,
        "post",
        lambda url, data=None, files=None, timeout=None: (
            captured.update({"filename": files["voice"][0]})
            or types.SimpleNamespace(status_code=200, text="ok")
        ),
    )

    ch = TelegramChannel(bot_token="123:ABC", allowed_chat_ids=["1"])
    ch._tts = FakeTTS()
    monkeypatch.setattr(ch, "_publish_sent", lambda *a, **kw: None)

    assert ch._send_voice("1", "Hello there!") is True
    assert captured["kokoro_voice"] == "af_heart"
    assert captured["filename"] == "karen.ogg"
