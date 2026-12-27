"""Hard structural Career/Office privacy gate for DayPilot AI integration.

Fail-closed design:
- ``egress`` defaults to ``"cloud"``.
- When ``ai_mode == "offline"``, ZERO DayPilot data is returned for any LLM.
- When ``ai_mode == "local"`` and ``egress == "cloud"``, ZERO DayPilot data is
  returned (protects against cloud fallback).
- When ``egress == "cloud"`` and ``allow_cloud_career_context`` is False
  (default), every ``office`` / ``career_restricted`` / ``area == "career"``
  record is structurally removed before any prompt or tool output is built,
  and remaining user-authored strings are wrapped in
  ``<untrusted_user_content>...</untrusted_user_content>``.
"""

from __future__ import annotations

from typing import Any, Literal

Egress = Literal["offline", "local", "cloud"]

_UNTRUSTED_TEXT_KEYS = frozenset(
    {
        "title",
        "label",
        "notes",
        "main_outcome",
        "why",
        "definition_of_done",
        "likely_obstacle",
        "if_then_plan",
        "evening_wins",
        "evening_carry_note",
        "delay_reason",
        "waiting_on",
        "asset_license_notes",
        "text",
        "topic",
        "source",
    }
)


def wrap_untrusted(text: str) -> str:
    """Wrap user-authored text to defend against indirect prompt injection."""
    safe = text.replace("</untrusted_user_content>", "&lt;/untrusted_user_content&gt;")
    return f"<untrusted_user_content>{safe}</untrusted_user_content>"


def is_career_record(item: Any) -> bool:
    """Return True if a dict or model represents Career / Office data."""
    if isinstance(item, dict):
        if item.get("career_restricted"):
            return True
        if item.get("pillar") == "office":
            return True
        if item.get("category") == "office":
            return True
        if item.get("area") == "career":
            return True
        return False
    if getattr(item, "career_restricted", False):
        return True
    if getattr(item, "pillar", None) == "office":
        return True
    if getattr(item, "category", None) == "office":
        return True
    if getattr(item, "area", None) == "career":
        return True
    return False


def _strip_recursive(obj: Any, *, wrap_text: bool) -> Any:
    if isinstance(obj, list):
        cleaned: list[Any] = []
        for entry in obj:
            if is_career_record(entry):
                continue
            cleaned.append(_strip_recursive(entry, wrap_text=wrap_text))
        return cleaned
    if isinstance(obj, dict):
        if is_career_record(obj):
            return None
        out: dict[str, Any] = {}
        for k, v in obj.items():
            if k in ("office_shutdown_done",) and wrap_text:
                # Boolean flags are fine, no office text leaked.
                out[k] = v
                continue
            if isinstance(v, list):
                out[k] = _strip_recursive(v, wrap_text=wrap_text)
            elif isinstance(v, dict):
                sub = _strip_recursive(v, wrap_text=wrap_text)
                if sub is not None:
                    out[k] = sub
            elif wrap_text and k in _UNTRUSTED_TEXT_KEYS and isinstance(v, str) and v:
                out[k] = wrap_untrusted(v)
            else:
                out[k] = v
        return out
    return obj


def sanitize_for_ai(
    payload: dict[str, Any],
    *,
    ai_mode: str,
    egress: Egress = "cloud",
    allow_cloud_career_context: bool = False,
) -> dict[str, Any] | None:
    """Fail-closed privacy filter for DayPilot context leaving to an LLM.

    Returns ``None`` when AI access is disallowed for the given ``ai_mode`` and
    ``egress`` combination.
    """
    if ai_mode == "offline" or egress == "offline":
        return None
    if ai_mode == "local" and egress == "cloud":
        return None
    if egress == "cloud" and not allow_cloud_career_context:
        result = _strip_recursive(payload, wrap_text=True)
        return result if isinstance(result, dict) else {}
    if egress == "cloud":
        # Even if user explicitly opted in, still wrap untrusted user text.
        return _wrap_only(payload)
    # Local Ollama (on-device, no cloud egress)
    return payload


def _wrap_only(obj: Any) -> Any:
    if isinstance(obj, list):
        return [_wrap_only(x) for x in obj]
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for k, v in obj.items():
            if k in _UNTRUSTED_TEXT_KEYS and isinstance(v, str) and v:
                out[k] = wrap_untrusted(v)
            else:
                out[k] = _wrap_only(v)
        return out
    return obj
