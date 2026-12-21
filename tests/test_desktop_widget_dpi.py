"""The orb's "ULTRON" label keeps its size relative to the orb at any display scale."""

from __future__ import annotations

import pytest

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")

DPIS = [96, 120, 144, 168, 192]  # 100%, 125%, 150%, 175%, 200%


def _orb_size(dpi: int) -> int:
    # Same as Widget.__init__: the 96 px orb scaled to real pixels.
    return round(96 * dpi / 96)


@pytest.mark.parametrize("dpi", DPIS)
def test_label_font_is_in_pixels(dpi):
    _, size, weight = ultron_desktop.widget_label_font(_orb_size(dpi))
    # Tk scales a positive (point) size by the DPI, which would scale the
    # already DPI-scaled label a second time. A negative size is pixels.
    assert size < 0
    assert weight == "bold"


def test_label_matches_original_look_at_100_percent():
    assert ultron_desktop.widget_label_font(96) == ("Segoe UI", -20, "bold")


@pytest.mark.parametrize("dpi", DPIS)
def test_label_scales_once_with_the_orb(dpi):
    orb = _orb_size(dpi)
    px = -ultron_desktop.widget_label_font(orb)[1]
    base = -ultron_desktop.widget_label_font(96)[1]
    # The label grows with the orb, not with the orb times the DPI again.
    assert px == pytest.approx(base * orb / 96, abs=1)
    # ...and fits the label strip under the orb (0.3 of the orb height).
    assert px < round(orb * 0.3)


def test_old_point_size_would_have_grown_twice():
    # Documents the bug: the old point size at 200% was 31 pt, which Tk draws
    # at 31 * 192/72 = 83 px, far wider than the 192 px orb can hold.
    orb = _orb_size(192)
    old_points = max(10, round(orb * 0.16))
    assert old_points * 192 / 72 > 2 * -ultron_desktop.widget_label_font(orb)[1]


def test_speaking_ring_draws_within_bounds_and_cleans_up():
    created: list[tuple[float, float, float, float, str]] = []
    deleted: list[int] = []
    lowered: list[tuple[int, int]] = []

    class _FakeCanvas:
        def __init__(self):
            self._next = 10

        def create_oval(self, x0, y0, x1, y1, *, outline="", width=1):
            self._next += 1
            created.append((x0, y0, x1, y1, outline))
            return self._next

        def delete(self, cid):
            deleted.append(cid)

        def tag_lower(self, cid, below):
            lowered.append((cid, below))

    w = ultron_desktop.Widget.__new__(ultron_desktop.Widget)
    w.SIZE = 96
    w.WIN_W = round(96 * 1.65)
    w.tick = 3
    w.img = 1
    w.canvas = _FakeCanvas()

    w._speaking_ring(True, "#ffc247")
    assert len(created) == 2
    assert len(lowered) == 2
    for x0, y0, x1, y1, outline in created:
        assert outline == "#ffc247"
        assert 0 <= x0 < x1 <= w.WIN_W
        assert 0 <= y0 < y1 <= w.SIZE

    w._speaking_ring(False, "#ffc247")
    assert len(deleted) == 2
    assert w._speak_ring_ids == []


def test_synth_persona_chime_wav_produces_valid_pcm_header() -> None:
    wav = ultron_desktop.synth_persona_chime_wav(
        {"wave": "sawtooth", "freqs": [140, 105, 210], "dur": 0.24}
    )
    assert wav[:4] == b"RIFF"
    assert wav[8:12] == b"WAVE"
    assert len(wav) > 1000
    assert ultron_desktop.play_persona_chime({"wave": "sine", "freqs": [440]}) is False
