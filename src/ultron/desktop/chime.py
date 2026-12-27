"""Persona boot/switch audio chime synthesizer (extracted from ultron_desktop.py)."""

from __future__ import annotations

import io
import math
import os
import struct
import sys
import wave


def synth_persona_chime_wav(
    chime: dict[str, object] | None, sample_rate: int = 22050
) -> bytes:
    """Synthesize a short in-memory 16-bit PCM WAV for a persona's chime spec."""
    spec = chime if isinstance(chime, dict) else {}
    wave_kind = str(spec.get("wave") or "sine").lower()
    raw_freqs = spec.get("freqs") or [440, 660]
    freqs = [
        max(60.0, min(4000.0, float(f)))
        for f in raw_freqs
        if isinstance(f, (int, float))
    ]
    if not freqs:
        freqs = [440.0, 660.0]
    dur = max(0.08, min(1.2, float(spec.get("dur") or 0.28)))
    step_s = dur / len(freqs)
    total_samples = max(1, int(sample_rate * dur))
    step_samples = max(1, int(sample_rate * step_s))
    amp = 0.22 * 32767.0

    pcm = bytearray()
    for i in range(total_samples):
        note_idx = min(len(freqs) - 1, i // step_samples)
        local_i = i - note_idx * step_samples
        t = i / sample_rate
        freq = freqs[note_idx]
        phase = (t * freq) % 1.0
        if wave_kind == "sawtooth":
            raw = 2.0 * phase - 1.0
        elif wave_kind == "triangle":
            raw = 4.0 * abs(phase - 0.5) - 1.0
        else:
            raw = math.sin(2.0 * math.pi * phase)
        env_pos = local_i / step_samples
        env = min(1.0, env_pos / 0.12) * min(1.0, (1.0 - env_pos) / 0.22)
        sample = max(-32767, min(32767, int(raw * env * amp)))
        pcm.extend(struct.pack("<h", sample))

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(pcm))
    return buf.getvalue()


def play_persona_chime(chime: dict[str, object] | None) -> bool:
    """Play a persona's boot/switch chime asynchronously on Windows."""
    if sys.platform != "win32" or os.environ.get("PYTEST_CURRENT_TEST"):
        return False
    try:
        import winsound

        wav_bytes = synth_persona_chime_wav(chime)
        winsound.PlaySound(
            wav_bytes,
            winsound.SND_MEMORY | winsound.SND_ASYNC | winsound.SND_NODEFAULT,
        )
        return True
    except Exception:
        return False
