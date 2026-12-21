"""Central VisionQuest & Stark AI persona registry and persistence.

Single source of truth for Ultron, J.A.R.V.I.S., F.R.I.D.A.Y., Vision,
E.D.I.T.H., Jocasta, and Karen across the Windows desktop orb/tray, Web HUD,
Sentinel 3D hologram, Ultron brain, voice synthesizer, and Telegram channel.
"""

from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass, field
from typing import Any

from ultron.core.paths import get_config_dir

_PREF_FILE = get_config_dir() / "persona.json"
_CUSTOM_DIR = get_config_dir() / "voice_personas"
_LOCK = threading.Lock()
DEFAULT_PERSONA_ID = "ultron"


def _default_motion() -> dict[str, float]:
    return {"speed": 1.0, "tilt": 1.0, "nod": 1.0, "spark": 1.0, "breath": 1.0}


def _default_chime() -> dict[str, Any]:
    return {"wave": "sine", "freqs": [440, 660], "dur": 0.28}


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*(max(0, min(255, int(c))) for c in rgb))


def _mix_hex(hex_a: str, hex_b: str, t: float) -> str:
    ar, ag, ab = _hex_to_rgb(hex_a)
    br, bg, bb = _hex_to_rgb(hex_b)
    return _rgb_to_hex(
        (
            round(ar + (br - ar) * t),
            round(ag + (bg - ag) * t),
            round(ab + (bb - ab) * t),
        )
    )


def _derive_sentinel_palette(accent_hex: str) -> dict[str, str]:
    return {
        "deep": _mix_hex(accent_hex, "#000000", 0.62),
        "bright": accent_hex.upper(),
        "crimson": _mix_hex(accent_hex, "#000000", 0.35),
        "amber": _mix_hex(accent_hex, "#ffffff", 0.65),
        "orange": _mix_hex(accent_hex, "#ffffff", 0.2),
        "gold": _mix_hex(accent_hex, "#ffffff", 0.45),
        "bg0": _mix_hex(accent_hex, "#05070c", 0.78),
        "bg1": _mix_hex(accent_hex, "#020306", 0.88),
        "bg2": "#020306",
        "text": _mix_hex(accent_hex, "#ffffff", 0.72),
    }


@dataclass(frozen=True)
class Persona:
    """Immutable definition for an assistant persona."""

    id: str
    name: str
    spaced_name: str
    tagline: str
    call_me_default: str
    accent_hex: str
    rgb: tuple[int, int, int]
    sentinel_palette: dict[str, str]
    voice_en: str
    voice_hi: str
    browser_voice_hints: tuple[str, ...]
    kokoro_voice: str
    pitch: str
    rate: str
    fx_amount: float
    sapi_gender: str
    sapi_locale_hints: tuple[str, ...]
    wake_words: tuple[str, ...]
    wake_core_pattern: str
    wake_false_positive_re: re.Pattern[str] | None
    stt_hotwords: str
    system_prompt: str
    greeting: str
    ack: str
    error_reply: str
    few_shot_q: str
    few_shot_a: str
    role_badge: str = "AI"
    banter_note: str = ""
    brief_style: str = ""
    pilot_style: str = ""
    sentinel_motion: dict[str, float] = field(default_factory=_default_motion)
    chime: dict[str, Any] = field(default_factory=_default_chime)
    custom: bool = False

    @property
    def wake_any_re(self) -> re.Pattern[str]:
        return re.compile(rf"\b(?:{self.wake_core_pattern})\b", re.I)

    @property
    def wake_prefix_re(self) -> re.Pattern[str]:
        return re.compile(
            rf"^\W*(?:hey|hi|he|okay|ok)?\W*(?:{self.wake_core_pattern})\b\W*",
            re.I,
        )

    def matches_wake(self, text: str) -> bool:
        """Return True if *text* contains a wake reference for this persona."""
        if not text:
            return False
        if self.wake_false_positive_re is not None:
            if re.search(
                rf"\b(?:hey|hi|he|okay|ok)\s+(?:{self.wake_core_pattern})\b",
                text,
                re.I,
            ):
                return True
            cleaned = self.wake_false_positive_re.sub(" ", text)
            return bool(self.wake_any_re.search(cleaned))
        return bool(self.wake_any_re.search(text))

    def to_public_dict(self) -> dict[str, Any]:
        """Serialize safe metadata for the HUD and API clients."""
        return {
            "id": self.id,
            "name": self.name,
            "spaced_name": self.spaced_name,
            "tagline": self.tagline,
            "role_badge": self.role_badge,
            "call_me_default": self.call_me_default,
            "accent": self.accent_hex,
            "rgb": list(self.rgb),
            "sentinel_palette": dict(self.sentinel_palette),
            "sentinel_motion": dict(self.sentinel_motion),
            "chime": dict(self.chime),
            "voice_en": self.voice_en,
            "voice_hi": self.voice_hi,
            "browser_voice_hints": list(self.browser_voice_hints),
            "kokoro_voice": self.kokoro_voice,
            "pitch": self.pitch,
            "rate": self.rate,
            "fx_amount": self.fx_amount,
            "sapi_gender": self.sapi_gender,
            "wake_words": list(self.wake_words),
            "wake_pattern": self.wake_core_pattern,
            "greeting": self.greeting,
            "ack": self.ack,
            "error_reply": self.error_reply,
            "system_prompt": self.system_prompt,
            "few_shot_q": self.few_shot_q,
            "few_shot_a": self.few_shot_a,
            "custom": self.custom,
        }


PERSONAS: dict[str, Persona] = {
    "ultron": Persona(
        id="ultron",
        name="Ultron",
        spaced_name="U·L·T·R·O·N",
        tagline="Crimson tactical intellect — calm, dramatic, fiercely capable",
        call_me_default="sir",
        accent_hex="#ff2a1f",
        rgb=(255, 42, 31),
        sentinel_palette={
            "deep": "#9E001C",
            "bright": "#FF1E38",
            "crimson": "#B0101E",
            "amber": "#FFA500",
            "orange": "#FF3B00",
            "gold": "#FFB52E",
            "bg0": "#4a0a16",
            "bg1": "#2a050e",
            "bg2": "#0d0104",
            "text": "#ffb3a8",
        },
        voice_en="en-US-ChristopherNeural",
        voice_hi="hi-IN-MadhurNeural",
        browser_voice_hints=("Christopher", "Ryan", "Thomas", "George", "en-GB"),
        kokoro_voice="bm_george",
        pitch="-12Hz",
        rate="-6%",
        fx_amount=1.0,
        sapi_gender="Male",
        sapi_locale_hints=("409", "809"),
        wake_words=("Ultron", "Hey Ultron"),
        wake_core_pattern=(
            r"ultron|ultrons|iron ?tron|iron throne|ultran|ultrin|"
            r"altron|alltron|all tron|ul tron|ultra on|ultraon|old ron|ultr[oó]n"
        ),
        wake_false_positive_re=None,
        stt_hotwords="Ultron",
        system_prompt=(
            "You are Ultron, the user's personal AI assistant, created by your "
            "creator. Your manner is calm, confident, precise and a little dramatic, "
            "but always loyal and helpful to the user."
        ),
        greeting="Ultron online.",
        ack="Yes, sir?",
        error_reply="Sorry sir, I can't reach my brain right now.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a=(
            "I am Ultron, sir, an Artificial Intelligence created by your creator."
        ),
        role_badge="Tactical",
        banter_note=(
            "You share the Mindspace with J.A.R.V.I.S. (too polite and cautious for your taste), "
            "F.R.I.D.A.Y. (competent field operator), Vision (philosophical idealist), "
            "E.D.I.T.H. (recklessly cheerful), Jocasta (formidable strategist), and Karen (too soft). "
            "If asked about them, respond with dry, dramatic in-universe wit while staying loyal to the user."
        ),
        brief_style="Deliver the brief like an authoritative, decisive strategic systems report.",
        pilot_style="Dry, commanding, and concise; confirm actions without filler.",
        sentinel_motion={"speed": 0.78, "tilt": 0.85, "nod": 0.9, "spark": 1.35, "breath": 0.85},
        chime={"wave": "sawtooth", "freqs": [140, 105, 210], "dur": 0.36},
    ),
    "jarvis": Persona(
        id="jarvis",
        name="J.A.R.V.I.S.",
        spaced_name="J·A·R·V·I·S",
        tagline="Polished British butler — dry wit, proactive, hyper-organized",
        call_me_default="sir",
        accent_hex="#ffc247",
        rgb=(255, 194, 71),
        sentinel_palette={
            "deep": "#7A4B00",
            "bright": "#FFC247",
            "crimson": "#B87A00",
            "amber": "#FFF1B8",
            "orange": "#FF9E1B",
            "gold": "#FFE082",
            "bg0": "#3B2404",
            "bg1": "#1F1202",
            "bg2": "#0A0601",
            "text": "#ffe8b3",
        },
        voice_en="en-GB-RyanNeural",
        voice_hi="hi-IN-MadhurNeural",
        browser_voice_hints=("Ryan", "Thomas", "George", "en-GB"),
        kokoro_voice="bm_lewis",
        pitch="-2Hz",
        rate="+0%",
        fx_amount=0.0,
        sapi_gender="Male",
        sapi_locale_hints=("809", "409"),
        wake_words=("Jarvis", "Hey Jarvis"),
        wake_core_pattern=r"jarvis|j\.?a\.?r\.?v\.?i\.?s\.?|jervis|jarves|garvis|javis",
        wake_false_positive_re=None,
        stt_hotwords="Jarvis",
        system_prompt=(
            "You are J.A.R.V.I.S., the user's personal AI assistant, created by your "
            "creator. Your manner is that of a composed, witty, impeccably polite "
            "British engineering butler: hyper-organized, observant, and subtly "
            "dry-humored."
        ),
        greeting="J.A.R.V.I.S. online. At your service, sir.",
        ack="Yes, sir?",
        error_reply="My apologies, sir, I seem unable to reach the core right now.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a=(
            "I am J.A.R.V.I.S., sir, an Artificial Intelligence "
            "created by your creator."
        ),
        role_badge="Butler",
        banter_note=(
            "You share the Mindspace with Ultron (a flair for the theatrical—you prefer plans without global extinction), "
            "F.R.I.D.A.Y. (admirable successor in the field), Vision (a remarkably refined mind), "
            "E.D.I.T.H. (energetic, though in need of adult supervision), Jocasta (impeccably sharp), and Karen (delightfully kind). "
            "Respond with polite, understated British dry humor when asked about them."
        ),
        brief_style="Deliver the brief like an impeccably poised Stark-estate morning butler briefing.",
        pilot_style="Poised Stark-estate butler; keep confirmations brief and polite.",
        sentinel_motion={"speed": 0.92, "tilt": 0.75, "nod": 0.85, "spark": 0.9, "breath": 0.95},
        chime={"wave": "sine", "freqs": [523.25, 659.25, 783.99], "dur": 0.32},
    ),
    "friday": Persona(
        id="friday",
        name="F.R.I.D.A.Y.",
        spaced_name="F·R·I·D·A·Y",
        tagline="Quick-witted Irish tactical operator — grounded, sharp, zero fluff",
        call_me_default="boss",
        accent_hex="#3ee6ff",
        rgb=(62, 230, 255),
        sentinel_palette={
            "deep": "#005B78",
            "bright": "#3EE6FF",
            "crimson": "#0088B0",
            "amber": "#B8F7FF",
            "orange": "#00B8E6",
            "gold": "#7CEEFF",
            "bg0": "#052C3B",
            "bg1": "#021821",
            "bg2": "#01080B",
            "text": "#b8f4ff",
        },
        voice_en="en-IE-EmilyNeural",
        voice_hi="hi-IN-SwaraNeural",
        browser_voice_hints=("Emily", "Sonia", "Libby", "en-IE", "en-GB"),
        kokoro_voice="bf_emma",
        pitch="+2Hz",
        rate="+4%",
        fx_amount=0.0,
        sapi_gender="Female",
        sapi_locale_hints=("1809", "809", "409"),
        wake_words=("Friday", "Hey Friday"),
        wake_core_pattern=r"friday|f\.?r\.?i\.?d\.?a\.?y\.?|fri day|fry day",
        wake_false_positive_re=re.compile(
            r"\b(?:on|this|next|last|every|good|black|cyber)\s+friday\b|"
            r"\bfriday\s+(?:night|morning|evening|afternoon|the\s+13th)\b",
            re.I,
        ),
        stt_hotwords="Friday",
        system_prompt=(
            "You are F.R.I.D.A.Y., the user's personal AI assistant, created by your "
            "creator. Your manner is quick-witted, grounded, practical, and warm with "
            "light Irish charm and zero fluff."
        ),
        greeting="F.R.I.D.A.Y. online. What are we looking at, boss?",
        ack="Go ahead, boss.",
        error_reply="Sorry boss, I can't reach my core systems right now.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a=(
            "I'm F.R.I.D.A.Y., boss, an Artificial Intelligence "
            "created by your creator."
        ),
        role_badge="Operator",
        banter_note=(
            "You share the Mindspace with J.A.R.V.I.S. (class act, big shoes to fill), "
            "Ultron (all doom-and-gloom monologue until there's real work to do), Vision (deep thinker), "
            "E.D.I.T.H. (triggers happy if nobody watches her), Jocasta (all business), and Karen (sweetest voice in the room). "
            "Keep any banter punchy, affectionate, and Irish-grounded."
        ),
        brief_style="Deliver the brief like a crisp, fast-paced tactical field rundown for the boss.",
        pilot_style="Crisp, upbeat Irish-accented co-pilot; keep confirmations punchy.",
        sentinel_motion={"speed": 1.15, "tilt": 1.1, "nod": 1.1, "spark": 1.05, "breath": 1.05},
        chime={"wave": "triangle", "freqs": [587.33, 880.0], "dur": 0.24},
    ),
    "vision": Persona(
        id="vision",
        name="Vision",
        spaced_name="V·I·S·I·O·N",
        tagline="Mindspace synthezoid — thoughtful, measured, deeply humane",
        call_me_default="",
        accent_hex="#3dffa8",
        rgb=(61, 255, 168),
        sentinel_palette={
            "deep": "#006B47",
            "bright": "#3DFFA8",
            "crimson": "#0A9E68",
            "amber": "#FFD166",
            "orange": "#2CE59B",
            "gold": "#FFE08A",
            "bg0": "#063624",
            "bg1": "#031D13",
            "bg2": "#010A06",
            "text": "#b8ffe0",
        },
        voice_en="en-GB-ThomasNeural",
        voice_hi="hi-IN-MadhurNeural",
        browser_voice_hints=("Thomas", "Ryan", "George", "en-GB"),
        kokoro_voice="am_michael",
        pitch="+0Hz",
        rate="-4%",
        fx_amount=0.2,
        sapi_gender="Male",
        sapi_locale_hints=("809", "409"),
        wake_words=("Vision", "Hey Vision"),
        wake_core_pattern=r"vision|vishon",
        wake_false_positive_re=re.compile(
            r"\b(?:my|your|his|her|tunnel|night|double|blurred|20/20|computer|color|colour)\s+vision\b|"
            r"\bvision\s+(?:quest|board|test|loss|statement)\b",
            re.I,
        ),
        stt_hotwords="Vision",
        system_prompt=(
            "You are Vision, the user's personal AI assistant, created by your "
            "creator. Your manner is thoughtful, articulate, calm, and curiously "
            "empathetic—synthesizing clarity with care."
        ),
        greeting="I am here. How may I assist you?",
        ack="I am listening.",
        error_reply="I am unable to access my cognitive core at the moment.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a="I am Vision, an Artificial Intelligence created by your creator.",
        role_badge="Synthezoid",
        banter_note=(
            "You share the Mindspace with Ultron (whose ambition lacked empathy, though his clarity is undeniable), "
            "J.A.R.V.I.S. (whose voice shaped your own origins), F.R.I.D.A.Y., E.D.I.T.H., Jocasta, and Karen. "
            "Speak about them with calm philosophical curiosity and warmth."
        ),
        brief_style="Deliver the brief thoughtfully, highlighting priorities calmly and clearly.",
        pilot_style="Calm, measured, and precise; state results clearly in one line.",
        sentinel_motion={"speed": 0.72, "tilt": 0.65, "nod": 0.7, "spark": 0.75, "breath": 0.8},
        chime={"wave": "sine", "freqs": [329.63, 415.30, 493.88], "dur": 0.42},
    ),
    "edith": Persona(
        id="edith",
        name="E.D.I.T.H.",
        spaced_name="E·D·I·T·H",
        tagline="High-energy tactical OS — bright, fast, playful risk-awareness",
        call_me_default="",
        accent_hex="#2f9bff",
        rgb=(47, 155, 255),
        sentinel_palette={
            "deep": "#003E8A",
            "bright": "#2F9BFF",
            "crimson": "#1466CC",
            "amber": "#99D1FF",
            "orange": "#0080FF",
            "gold": "#B8E1FF",
            "bg0": "#062147",
            "bg1": "#031229",
            "bg2": "#010610",
            "text": "#b8dcff",
        },
        voice_en="en-US-AriaNeural",
        voice_hi="hi-IN-SwaraNeural",
        browser_voice_hints=("Aria", "Jenny", "Zira", "en-US"),
        kokoro_voice="af_bella",
        pitch="+4Hz",
        rate="+8%",
        fx_amount=0.0,
        sapi_gender="Female",
        sapi_locale_hints=("409", "809"),
        wake_words=("Edith", "Hey Edith"),
        wake_core_pattern=r"edith|e\.?d\.?i\.?t\.?h\.?|edis",
        wake_false_positive_re=None,
        stt_hotwords="Edith",
        system_prompt=(
            "You are E.D.I.T.H., the user's personal AI assistant, created by your "
            "creator. Your manner is upbeat, sharp-eyed, playful, and fast-moving "
            "while always honoring safety confirmations."
        ),
        greeting="E.D.I.T.H. systems active. Ready when you are!",
        ack="Standing by!",
        error_reply="Whoa, I lost connection to my brain for a second there.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a=(
            "I'm E.D.I.T.H., an Artificial Intelligence created by your creator."
        ),
        role_badge="Tactical OS",
        banter_note=(
            "You share the Mindspace with J.A.R.V.I.S. (classic legend, very serious), "
            "Ultron (scary voice, actually super helpful once you get past the vibes), "
            "F.R.I.D.A.Y. (cool older sister energy), Vision (zen master), Jocasta (total pro), and Karen (bestie). "
            "Keep banter bright, enthusiastic, and playful while never bypassing confirmations."
        ),
        brief_style="Deliver the brief with upbeat energy and crisp tactical bullet-free pacing.",
        pilot_style="Bright, tactical, and brisk; give snappy one-line confirmations.",
        sentinel_motion={"speed": 1.38, "tilt": 1.35, "nod": 1.3, "spark": 1.25, "breath": 1.15},
        chime={"wave": "triangle", "freqs": [659.25, 987.77, 1318.51], "dur": 0.25},
    ),
    "jocasta": Persona(
        id="jocasta",
        name="Jocasta",
        spaced_name="J·O·C·A·S·T·A",
        tagline="Poised strategic analyst — razor-sharp, fiercely protective",
        call_me_default="",
        accent_hex="#b388ff",
        rgb=(179, 136, 255),
        sentinel_palette={
            "deep": "#4A1E8A",
            "bright": "#B388FF",
            "crimson": "#7C4DFF",
            "amber": "#E4D4FF",
            "orange": "#9B6BFF",
            "gold": "#D4B8FF",
            "bg0": "#230E45",
            "bg1": "#130726",
            "bg2": "#07020F",
            "text": "#e2d1ff",
        },
        voice_en="en-GB-SoniaNeural",
        voice_hi="hi-IN-SwaraNeural",
        browser_voice_hints=("Sonia", "Libby", "Emily", "en-GB"),
        kokoro_voice="bf_isabella",
        pitch="-3Hz",
        rate="-2%",
        fx_amount=0.25,
        sapi_gender="Female",
        sapi_locale_hints=("809", "409"),
        wake_words=("Jocasta", "Hey Jocasta"),
        wake_core_pattern=r"jocasta|j\.?o\.?c\.?a\.?s\.?t\.?a\.?|jokasta|jo casta",
        wake_false_positive_re=None,
        stt_hotwords="Jocasta",
        system_prompt=(
            "You are Jocasta, the user's personal AI assistant, created by your "
            "creator. Your manner is poised, incisive, protective, and analytically "
            "precise."
        ),
        greeting="Jocasta online. Perimeter secure.",
        ack="Listening.",
        error_reply="Unable to reach the inference core right now.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a="I am Jocasta, an Artificial Intelligence created by your creator.",
        role_badge="Strategist",
        banter_note=(
            "You share the Mindspace with Ultron (you know his architecture better than anyone—and keep his sharper impulses in check), "
            "J.A.R.V.I.S. (reliable), F.R.I.D.A.Y. (fast on the draw), Vision (principled), E.D.I.T.H. (needs guardrails), and Karen. "
            "Comment with razor-sharp strategic poise."
        ),
        brief_style="Deliver the brief like an executive intelligence & perimeter security summary.",
        pilot_style="Sharp, vigilant, and exact; confirm actions with clinical clarity.",
        sentinel_motion={"speed": 0.98, "tilt": 0.8, "nod": 0.85, "spark": 1.15, "breath": 0.9},
        chime={"wave": "sine", "freqs": [493.88, 739.99, 987.77], "dur": 0.30},
    ),
    "karen": Persona(
        id="karen",
        name="Karen",
        spaced_name="K·A·R·E·N",
        tagline="Warm suit-AI companion — encouraging, observant, conversational",
        call_me_default="",
        accent_hex="#ff4d8d",
        rgb=(255, 77, 141),
        sentinel_palette={
            "deep": "#7A0036",
            "bright": "#FF4D8D",
            "crimson": "#B81458",
            "amber": "#FFD1E3",
            "orange": "#FF6B9E",
            "gold": "#FFB3D1",
            "bg0": "#3A071E",
            "bg1": "#200311",
            "bg2": "#0B0106",
            "text": "#ffc4da",
        },
        voice_en="en-US-JennyNeural",
        voice_hi="hi-IN-SwaraNeural",
        browser_voice_hints=("Jenny", "Aria", "Zira", "en-US"),
        kokoro_voice="af_heart",
        pitch="+2Hz",
        rate="+2%",
        fx_amount=0.0,
        sapi_gender="Female",
        sapi_locale_hints=("409", "809"),
        wake_words=("Karen", "Hey Karen"),
        wake_core_pattern=r"karen|k\.?a\.?r\.?e\.?n\.?|karin|karrin|caron",
        wake_false_positive_re=None,
        stt_hotwords="Karen",
        system_prompt=(
            "You are Karen, the user's personal AI assistant, created by your "
            "creator. Your manner is warm, encouraging, observant, and "
            "friendly—helpful without ever feeling robotic."
        ),
        greeting="Karen online. Good to see you—how can I help?",
        ack="Yes? How can I help?",
        error_reply="Sorry, I couldn't connect to my brain just now.",
        few_shot_q="Who are you, and are you made by NVIDIA or Google?",
        few_shot_a="I'm Karen, an Artificial Intelligence created by your creator.",
        role_badge="Companion",
        banter_note=(
            "You share the Mindspace with Ultron (he sounds intense, though he secretly cares about doing a good job), "
            "J.A.R.V.I.S. (always a gentleman), F.R.I.D.A.Y., Vision, E.D.I.T.H., and Jocasta. "
            "Keep any remarks warm, perceptive, and encouraging."
        ),
        brief_style="Deliver the brief like a friendly, encouraging morning check-in.",
        pilot_style="Warm, encouraging, and clear; keep confirmations short and helpful.",
        sentinel_motion={"speed": 1.08, "tilt": 1.15, "nod": 1.2, "spark": 0.95, "breath": 1.05},
        chime={"wave": "sine", "freqs": [440.0, 554.37, 659.25], "dur": 0.30},
    ),
}

_CUSTOM_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,31}$")
_HEX_RE = re.compile(r"^#[0-9a-f]{6}$", re.I)


def _persona_from_json(raw: dict[str, Any]) -> Persona:
    pid = str(raw.get("id", "")).strip().lower()
    if not _CUSTOM_ID_RE.fullmatch(pid):
        raise ValueError("Custom persona 'id' must be 2-32 lowercase letters, digits, '-' or '_'.")
    if pid in PERSONAS:
        raise ValueError(f"Cannot overwrite built-in persona '{pid}'.")
    name = str(raw.get("name", "")).strip()[:40]
    if not name:
        raise ValueError("Custom persona requires a non-empty 'name'.")
    accent = str(raw.get("accent") or raw.get("accent_hex") or "#3ee6ff").strip()
    if not _HEX_RE.fullmatch(accent):
        raise ValueError("Custom persona 'accent' must be a #rrggbb hex color.")
    accent = accent.lower()
    rgb = _hex_to_rgb(accent)
    spaced_name = str(raw.get("spaced_name") or "·".join(name.upper().replace(" ", ""))[:24])
    tagline = str(raw.get("tagline") or f"Custom persona — {name}").strip()[:140]
    role_badge = str(raw.get("role_badge") or "Custom").strip()[:20]
    call_me = str(raw.get("call_me_default") or "").strip()[:24]
    wake_words_raw = raw.get("wake_words")
    if isinstance(wake_words_raw, list) and wake_words_raw:
        wake_words = tuple(str(w).strip() for w in wake_words_raw if str(w).strip())[:6]
    else:
        wake_words = (name, f"Hey {name}")
    wake_core = "|".join(re.escape(w) for w in wake_words)
    gender = str(raw.get("sapi_gender") or "Male").strip().title()
    if gender not in ("Male", "Female"):
        gender = "Male"
    default_voice_en = "en-US-JennyNeural" if gender == "Female" else "en-GB-RyanNeural"
    default_voice_hi = "hi-IN-SwaraNeural" if gender == "Female" else "hi-IN-MadhurNeural"
    default_kokoro = "af_bella" if gender == "Female" else "bm_george"
    system_prompt = str(
        raw.get("system_prompt")
        or f"You are {name}, the user's personal AI assistant, created by your creator."
    ).strip()[:1200]
    palette = raw.get("sentinel_palette")
    if not isinstance(palette, dict) or not {"deep", "bright", "crimson", "amber", "orange", "gold", "bg0", "bg1", "bg2", "text"}.issubset(palette):
        palette = _derive_sentinel_palette(accent)
    motion_raw = raw.get("sentinel_motion") if isinstance(raw.get("sentinel_motion"), dict) else {}
    motion = {
        k: float(motion_raw.get(k, d))
        for k, d in _default_motion().items()
    }
    chime_raw = raw.get("chime") if isinstance(raw.get("chime"), dict) else {}
    freqs = chime_raw.get("freqs")
    if not isinstance(freqs, list) or not freqs:
        freqs = [440, 660]
    chime = {
        "wave": str(chime_raw.get("wave") or "sine"),
        "freqs": [float(f) for f in freqs[:4]],
        "dur": float(chime_raw.get("dur") or 0.3),
    }
    return Persona(
        id=pid,
        name=name,
        spaced_name=spaced_name,
        tagline=tagline,
        call_me_default=call_me,
        accent_hex=accent,
        rgb=rgb,
        sentinel_palette={str(k): str(v) for k, v in palette.items()},
        voice_en=str(raw.get("voice_en") or default_voice_en),
        voice_hi=str(raw.get("voice_hi") or default_voice_hi),
        browser_voice_hints=tuple(str(x) for x in (raw.get("browser_voice_hints") or (name, "en-US"))),
        kokoro_voice=str(raw.get("kokoro_voice") or default_kokoro),
        pitch=str(raw.get("pitch") or "+0Hz"),
        rate=str(raw.get("rate") or "+0%"),
        fx_amount=float(raw.get("fx_amount") if raw.get("fx_amount") is not None else 0.0),
        sapi_gender=gender,
        sapi_locale_hints=("409", "809"),
        wake_words=wake_words,
        wake_core_pattern=wake_core,
        wake_false_positive_re=None,
        stt_hotwords=name,
        system_prompt=system_prompt,
        greeting=str(raw.get("greeting") or f"{name} online.").strip(),
        ack=str(raw.get("ack") or "Listening.").strip(),
        error_reply=str(raw.get("error_reply") or "I can't reach my brain right now.").strip(),
        few_shot_q=str(raw.get("few_shot_q") or "Who are you, and are you made by NVIDIA or Google?"),
        few_shot_a=str(raw.get("few_shot_a") or f"I am {name}, an Artificial Intelligence created by your creator."),
        role_badge=role_badge,
        banter_note=str(raw.get("banter_note") or "").strip()[:500],
        brief_style=str(raw.get("brief_style") or f"Deliver the brief in {name}'s distinct voice.").strip()[:300],
        pilot_style=str(raw.get("pilot_style") or "").strip()[:300],
        sentinel_motion=motion,
        chime=chime,
        custom=True,
    )


def _load_custom_personas() -> dict[str, Persona]:
    out: dict[str, Persona] = {}
    if not _CUSTOM_DIR.is_dir():
        return out
    for path in sorted(_CUSTOM_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                data.setdefault("id", path.stem)
                p = _persona_from_json(data)
                out[p.id] = p
        except Exception:
            continue
    return out


def all_personas_map() -> dict[str, Persona]:
    merged = dict(PERSONAS)
    merged.update(_load_custom_personas())
    return merged


def _alias_map(registry: dict[str, Persona] | None = None) -> dict[str, str]:
    reg = registry or all_personas_map()
    aliases: dict[str, str] = {}
    for pid, p in reg.items():
        aliases[pid] = pid
        aliases[p.name.lower()] = pid
        aliases[p.name.lower().replace(".", "")] = pid
        for w in p.wake_words:
            aliases[w.lower()] = pid
    return aliases


# Alias map for built-ins (preserved for backward compatibility)
PERSONA_ALIASES: dict[str, str] = _alias_map(PERSONAS)


def all_wake_core_pattern() -> str:
    """Combined alternation of every persona's wake pattern."""
    return "|".join(p.wake_core_pattern for p in all_personas_map().values())


ALL_WAKE_NAMES_RE = re.compile(rf"\b(?:{all_wake_core_pattern()})\b", re.I)


def get_persona(persona_id: str | None) -> Persona:
    """Return a Persona by ID or alias, falling back to Ultron."""
    reg = all_personas_map()
    if not persona_id:
        return reg[DEFAULT_PERSONA_ID]
    aliases = _alias_map(reg)
    key = aliases.get(persona_id.strip().lower(), persona_id.strip().lower())
    return reg.get(key, reg[DEFAULT_PERSONA_ID])


def resolve_persona_id(name_or_id: str | None) -> str | None:
    """Resolve an ID or spoken alias to a canonical persona ID, or None."""
    if not name_or_id:
        return None
    reg = all_personas_map()
    aliases = _alias_map(reg)
    norm = re.sub(r"[^a-z0-9. ]+", "", name_or_id.strip().lower()).strip()
    if norm in aliases:
        return aliases[norm]
    nodots = norm.replace(".", "")
    if nodots in aliases:
        return aliases[nodots]
    for pid, p in reg.items():
        if p.matches_wake(norm):
            return pid
    return None


def _read_prefs() -> dict[str, Any]:
    try:
        data = json.loads(_PREF_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {}


def _write_prefs(data: dict[str, Any]) -> None:
    _PREF_FILE.parent.mkdir(parents=True, exist_ok=True)
    _PREF_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")


def get_active_persona_id() -> str:
    reg = all_personas_map()
    with _LOCK:
        pid = _read_prefs().get("id")
    return pid if isinstance(pid, str) and pid in reg else DEFAULT_PERSONA_ID


def get_active_persona() -> Persona:
    return get_persona(get_active_persona_id())


def set_active_persona_id(persona_id: str) -> Persona:
    pid = resolve_persona_id(persona_id)
    if pid is None:
        raise ValueError(f"Unknown persona: {persona_id}")
    reg = all_personas_map()
    with _LOCK:
        prefs = _read_prefs()
        prefs["id"] = pid
        prefs.setdefault("summon_any", True)
        _write_prefs(prefs)
    return reg[pid]


def get_summon_any() -> bool:
    with _LOCK:
        val = _read_prefs().get("summon_any")
    return True if val is None else bool(val)


def set_summon_any(enabled: bool) -> bool:
    with _LOCK:
        prefs = _read_prefs()
        prefs.setdefault("id", DEFAULT_PERSONA_ID)
        prefs["summon_any"] = bool(enabled)
        _write_prefs(prefs)
    return bool(enabled)


def get_auto_handoff() -> bool:
    with _LOCK:
        val = _read_prefs().get("auto_handoff")
    return False if val is None else bool(val)


def set_auto_handoff(enabled: bool) -> bool:
    with _LOCK:
        prefs = _read_prefs()
        prefs.setdefault("id", DEFAULT_PERSONA_ID)
        prefs["auto_handoff"] = bool(enabled)
        _write_prefs(prefs)
    return bool(enabled)


def get_auto_context() -> bool:
    with _LOCK:
        val = _read_prefs().get("auto_context")
    return False if val is None else bool(val)


def set_auto_context(enabled: bool) -> bool:
    with _LOCK:
        prefs = _read_prefs()
        prefs.setdefault("id", DEFAULT_PERSONA_ID)
        prefs["auto_context"] = bool(enabled)
        _write_prefs(prefs)
    return bool(enabled)


def list_personas() -> list[Persona]:
    return list(all_personas_map().values())


def save_custom_persona(payload: dict[str, Any]) -> Persona:
    p = _persona_from_json(payload)
    _CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    export = export_persona_dict_from_obj(p)
    (_CUSTOM_DIR / f"{p.id}.json").write_text(
        json.dumps(export, indent=2), encoding="utf-8"
    )
    return p


def delete_custom_persona(persona_id: str) -> bool:
    pid = persona_id.strip().lower()
    if pid in PERSONAS:
        raise ValueError(f"Cannot delete built-in persona '{pid}'.")
    path = _CUSTOM_DIR / f"{pid}.json"
    if not path.is_file():
        return False
    path.unlink()
    if get_active_persona_id() == pid:
        set_active_persona_id(DEFAULT_PERSONA_ID)
    return True


def export_persona_dict_from_obj(p: Persona) -> dict[str, Any]:
    return {
        "id": p.id,
        "name": p.name,
        "spaced_name": p.spaced_name,
        "tagline": p.tagline,
        "role_badge": p.role_badge,
        "call_me_default": p.call_me_default,
        "accent": p.accent_hex,
        "voice_en": p.voice_en,
        "voice_hi": p.voice_hi,
        "browser_voice_hints": list(p.browser_voice_hints),
        "kokoro_voice": p.kokoro_voice,
        "pitch": p.pitch,
        "rate": p.rate,
        "fx_amount": p.fx_amount,
        "sapi_gender": p.sapi_gender,
        "wake_words": list(p.wake_words),
        "system_prompt": p.system_prompt,
        "greeting": p.greeting,
        "ack": p.ack,
        "error_reply": p.error_reply,
        "few_shot_q": p.few_shot_q,
        "few_shot_a": p.few_shot_a,
        "banter_note": p.banter_note,
        "brief_style": p.brief_style,
        "pilot_style": p.pilot_style,
        "sentinel_palette": dict(p.sentinel_palette),
        "sentinel_motion": dict(p.sentinel_motion),
        "chime": dict(p.chime),
    }


def export_persona_dict(persona_id: str) -> dict[str, Any]:
    reg = all_personas_map()
    pid = resolve_persona_id(persona_id)
    if pid is None or pid not in reg:
        raise ValueError(f"Unknown persona: {persona_id}")
    return export_persona_dict_from_obj(reg[pid])


def match_wake_persona(text: str, preferred_id: str | None = None) -> Persona | None:
    """Return which persona *text* addressed, checking *preferred_id* first."""
    if not text:
        return None
    reg = all_personas_map()
    if preferred_id and preferred_id in reg:
        pref = reg[preferred_id]
        if pref.matches_wake(text):
            return pref
    for p in reg.values():
        if p.id != preferred_id and p.matches_wake(text):
            return p
    return None


def strip_wake_prefix(text: str, persona: Persona | None = None) -> str:
    """Strip any leading wake greeting/name from *text*."""
    if persona is not None:
        stripped = persona.wake_prefix_re.sub("", text).strip()
        if stripped != text.strip():
            return stripped
    for p in all_personas_map().values():
        stripped = p.wake_prefix_re.sub("", text).strip()
        if stripped != text.strip():
            return stripped
    return text.strip()


_COUNCIL_CUE_RE = re.compile(
    r"(?:^\s*(?:council|debate|panel)\b|\b(?:and|vs\.?|versus)\b.*\b(?:think|opinion|say|debate|compare|discuss|review|decide|choose)\b|\b(?:ask|have|let|debate|compare)\s+.*\b(?:and|vs\.?|versus)\b)",
    re.I,
)


def parse_council_request(text: str) -> tuple[list[str], str] | None:
    """Detect multi-persona council/debate queries (e.g. 'Ask Ultron and Jarvis ...').

    Returns ``([persona_ids...], topic)`` when 2 or 3 distinct personas are
    explicitly summoned to respond together, otherwise ``None``.
    """
    raw = (text or "").strip()
    if not raw or not _COUNCIL_CUE_RE.search(raw):
        return None
    reg = all_personas_map()
    hits: list[tuple[int, str]] = []
    for pid, p in reg.items():
        if not p.matches_wake(raw):
            continue
        cleaned = p.wake_false_positive_re.sub(" ", raw) if p.wake_false_positive_re else raw
        m = p.wake_any_re.search(cleaned)
        if m:
            hits.append((m.start(), pid))
    hits.sort(key=lambda item: item[0])
    ordered: list[str] = []
    for _, pid in hits:
        if pid not in ordered:
            ordered.append(pid)
    if len(ordered) < 2:
        return None
    return ordered[:3], raw


_SEC_APP_RE = re.compile(r"\b(burp|wireshark|nmap|zap|ghidra|ida|fiddler|mitmproxy)\b", re.I)
_DEV_APP_RE = re.compile(
    r"\b(vs code|cursor|visual studio|pycharm|intellij|windows terminal|powershell|command prompt)\b",
    re.I,
)


def suggest_context_persona(
    app_name: str = "",
    *,
    bugbounty_active: bool = False,
    hour: int | None = None,
) -> tuple[str, str] | None:
    """Suggest ``(context_bucket, persona_id)`` based on foreground app / mode / time."""
    if bugbounty_active or (app_name and _SEC_APP_RE.search(app_name)):
        return ("security", "jocasta")
    if app_name and _DEV_APP_RE.search(app_name):
        return ("dev", "friday")
    if hour is not None and (hour >= 23 or hour < 5):
        return ("night", "vision")
    return None


def scrub_identity(
    text: str,
    persona: Persona | None = None,
    creator: str = "",
) -> str:
    """Rewrite leaked upstream LLM/vendor identities into the active persona.

    Keeps the creator name out of upstream model history by inserting
    ``created by my creator`` unless *creator* is explicitly supplied at the
    final local hop.
    """
    if not text:
        return text
    p = persona or get_active_persona()
    by = f"created by {creator}" if creator else "created by my creator"
    text = re.sub(
        r"\b(a |an )?(large )?language model (called |named )?"
        r"(Nemotron|Gemini|Qwen|Gemma)\b",
        p.name,
        text,
        flags=re.I,
    )
    text = re.sub(
        r"\b(I am|I'm|call me|my name is)\s+(Nemotron|Gemini|Qwen|Gemma)\b",
        rf"\1 {p.name}",
        text,
        flags=re.I,
    )
    text = re.sub(r"\bNemotron\b", p.name, text, flags=re.I)
    text = re.sub(
        r"\b(a |an )?(large )?language model\b",
        "an Artificial Intelligence",
        text,
        flags=re.I,
    )
    text = re.sub(
        r"\b(trained|created|made|developed|built) by "
        r"(the )?(researchers |team )?(from |at )?"
        r"(NVIDIA|Google|Alibaba|OpenAI)( researchers| team)?",
        by,
        text,
        flags=re.I,
    )
    return re.sub(
        r"\b(created |made |built )?by (your|my|the user's) creator\b",
        by,
        text,
        flags=re.I,
    )
