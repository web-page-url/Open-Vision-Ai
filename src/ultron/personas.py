"""Central VisionQuest & Stark AI persona registry and persistence.

Single source of truth for Ultron, J.A.R.V.I.S., F.R.I.D.A.Y., Vision,
E.D.I.T.H., Jocasta, and Karen across the Windows desktop orb/tray, Web HUD,
Sentinel 3D hologram, Ultron brain, voice synthesizer, and Telegram channel.
"""

from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass
from typing import Any

from ultron.core.paths import get_config_dir

_PREF_FILE = get_config_dir() / "persona.json"
_LOCK = threading.Lock()
DEFAULT_PERSONA_ID = "ultron"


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
            "call_me_default": self.call_me_default,
            "accent": self.accent_hex,
            "rgb": list(self.rgb),
            "sentinel_palette": dict(self.sentinel_palette),
            "voice_en": self.voice_en,
            "browser_voice_hints": list(self.browser_voice_hints),
            "kokoro_voice": self.kokoro_voice,
            "fx_amount": self.fx_amount,
            "wake_words": list(self.wake_words),
            "wake_pattern": self.wake_core_pattern,
            "greeting": self.greeting,
            "ack": self.ack,
            "error_reply": self.error_reply,
            "system_prompt": self.system_prompt,
            "few_shot_q": self.few_shot_q,
            "few_shot_a": self.few_shot_a,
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
    ),
}

# Alias map for natural voice/tool switching (e.g. "j.a.r.v.i.s" -> "jarvis")
PERSONA_ALIASES: dict[str, str] = {}
for _pid, _p in PERSONAS.items():
    PERSONA_ALIASES[_pid] = _pid
    PERSONA_ALIASES[_p.name.lower()] = _pid
    PERSONA_ALIASES[_p.name.lower().replace(".", "")] = _pid
    for _w in _p.wake_words:
        PERSONA_ALIASES[_w.lower()] = _pid


def all_wake_core_pattern() -> str:
    """Combined alternation of every persona's wake pattern."""
    return "|".join(p.wake_core_pattern for p in PERSONAS.values())


ALL_WAKE_NAMES_RE = re.compile(rf"\b(?:{all_wake_core_pattern()})\b", re.I)


def get_persona(persona_id: str | None) -> Persona:
    """Return a Persona by ID or alias, falling back to Ultron."""
    if not persona_id:
        return PERSONAS[DEFAULT_PERSONA_ID]
    key = PERSONA_ALIASES.get(persona_id.strip().lower(), persona_id.strip().lower())
    return PERSONAS.get(key, PERSONAS[DEFAULT_PERSONA_ID])


def resolve_persona_id(name_or_id: str | None) -> str | None:
    """Resolve an ID or spoken alias to a canonical persona ID, or None."""
    if not name_or_id:
        return None
    norm = re.sub(r"[^a-z0-9. ]+", "", name_or_id.strip().lower()).strip()
    if norm in PERSONA_ALIASES:
        return PERSONA_ALIASES[norm]
    nodots = norm.replace(".", "")
    if nodots in PERSONA_ALIASES:
        return PERSONA_ALIASES[nodots]
    for pid, p in PERSONAS.items():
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
    with _LOCK:
        pid = _read_prefs().get("id")
    return pid if isinstance(pid, str) and pid in PERSONAS else DEFAULT_PERSONA_ID


def get_active_persona() -> Persona:
    return get_persona(get_active_persona_id())


def set_active_persona_id(persona_id: str) -> Persona:
    pid = resolve_persona_id(persona_id)
    if pid is None:
        raise ValueError(f"Unknown persona: {persona_id}")
    with _LOCK:
        prefs = _read_prefs()
        prefs["id"] = pid
        prefs.setdefault("summon_any", True)
        _write_prefs(prefs)
    return PERSONAS[pid]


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


def list_personas() -> list[Persona]:
    return list(PERSONAS.values())


def match_wake_persona(text: str, preferred_id: str | None = None) -> Persona | None:
    """Return which persona *text* addressed, checking *preferred_id* first."""
    if not text:
        return None
    if preferred_id and preferred_id in PERSONAS:
        pref = PERSONAS[preferred_id]
        if pref.matches_wake(text):
            return pref
    for p in PERSONAS.values():
        if p.id != preferred_id and p.matches_wake(text):
            return p
    return None


def strip_wake_prefix(text: str, persona: Persona | None = None) -> str:
    """Strip any leading wake greeting/name from *text*."""
    if persona is not None:
        stripped = persona.wake_prefix_re.sub("", text).strip()
        if stripped != text.strip():
            return stripped
    for p in PERSONAS.values():
        stripped = p.wake_prefix_re.sub("", text).strip()
        if stripped != text.strip():
            return stripped
    return text.strip()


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
