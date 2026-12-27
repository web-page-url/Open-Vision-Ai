"""Shared CSRF, Origin, Host, and owner-lock guard for Ultron & DayPilot routes.

Extracted from ``ultron_brain.py`` so both ``ultron_router`` and
``daypilot_router`` enforce identical local-origin and Tailscale phone-link
protection without circular imports.
"""

from __future__ import annotations

import os

from fastapi import HTTPException, Request

_HUD_PORT = os.environ.get("ULTRON_HUD_PORT", "")
_API_PORT = os.environ.get("ULTRON_API_PORT", "")
_HUD_ORIGINS = ",".join(
    f"http://{h}:{p}"
    for h in ("127.0.0.1", "localhost")
    for p in (
        *(
            [int(_HUD_PORT)] if _HUD_PORT.isdigit() else range(5173, 5183)
        ),
        *(
            [int(_API_PORT)] if _API_PORT.isdigit() else range(8000, 8010)
        ),
    )
)
_ALLOWED_ORIGINS = {
    o.strip()
    for o in os.environ.get("ULTRON_ALLOWED_ORIGINS", _HUD_ORIGINS).split(",")
    if o.strip()
} | {
    "http://tauri.localhost"
}  # the Android app's webview (any other app is a local program anyway)


def check_ultron_request(request: Request, json_body: bool = False) -> None:
    """CSRF + DNS-rebinding guard for every Ultron and DayPilot route.

    A foreign Origin is refused (CSRF). The Host header must be this PC:
    a DNS-rebinding page would send its own domain as Host, and same-origin
    GETs carry no Origin, so this is what keeps it from reading private local
    state, reminders, or DayPilot records.
    """
    origin = request.headers.get("origin")
    if origin is not None and origin not in _ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Origin not allowed")
    from ultron import owner_lock, phone_link

    # Off this PC: only the paired phone (Tailscale), carrying its key.
    if not phone_link.is_local(request.headers) and not phone_link.verify(
        request.headers.get(phone_link.HEADER)
    ):
        raise HTTPException(status_code=403, detail="Host not allowed")

    owner_lock.owner_ok.set(owner_lock.verify(request.headers.get("x-ultron-owner")))
    if json_body and not request.headers.get("content-type", "").lower().startswith(
        "application/json"
    ):
        raise HTTPException(status_code=415, detail="JSON required")
