"""Security middleware -- HTTP security headers and request guards."""

from __future__ import annotations

from typing import Any

__all__ = ["SECURITY_HEADERS", "create_security_middleware"]


def create_security_middleware() -> Any:
    """Create a FastAPI middleware that adds security headers.

    Returns a middleware class/callable, or None if FastAPI is not available.

    Headers added:
    - X-Content-Type-Options: nosniff
    - X-Frame-Options: DENY
    - X-XSS-Protection: 1; mode=block
    - Strict-Transport-Security: max-age=31536000; includeSubDomains
    - Referrer-Policy: strict-origin-when-cross-origin
    - Permissions-Policy: camera=(self), microphone=(self), geolocation=()

    OPTIONS requests are passed through without headers so that
    CORS preflight is not blocked.
    """
    try:
        from starlette.middleware.base import BaseHTTPMiddleware
        from starlette.requests import Request
        from starlette.responses import Response
    except ImportError:
        return None

    class SecurityHeadersMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request: Request, call_next: Any) -> Response:
            # Let CORS preflight requests pass through without
            # security headers that would conflict with CORS.
            if request.method == "OPTIONS":
                return await call_next(request)

            response = await call_next(request)
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["X-XSS-Protection"] = "1; mode=block"
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )
            response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
            # (self): the UI records voice, and the phone's web app shows its
            # camera, from this same origin. An empty allowlist blocked both.
            response.headers["Permissions-Policy"] = (
                "camera=(self), microphone=(self), geolocation=()"
            )
            # Embedded 3D Sentinel & Vision Tracker frames load inside the local
            # HUD iframe (localhost <-> 127.0.0.1) and fetch Three.js/MediaPipe
            # modules from jsDelivr.
            if request.url.path.startswith(("/sentinel/", "/vision-tracker/")):
                response.headers["Content-Security-Policy"] = (
                    "default-src 'self' 'unsafe-inline' 'unsafe-eval' "
                    "https://cdn.jsdelivr.net; "
                    "connect-src 'self' https://cdn.jsdelivr.net; "
                    "img-src 'self' data: blob:; "
                    "media-src 'self' blob:; "
                    "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*"
                )
            else:
                response.headers["X-Frame-Options"] = "DENY"
                # media-src blob: lets the UI play synthesized speech, which
                # arrives as a blob URL; frame-src allows local Sentinel iframe.
                response.headers["Content-Security-Policy"] = (
                    "default-src 'self' 'unsafe-inline' 'unsafe-eval'; "
                    "media-src 'self' blob:; "
                    "frame-src 'self' http://127.0.0.1:* http://localhost:*"
                )
            return response

    return SecurityHeadersMiddleware


# Also export the header values as constants for testing
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-XSS-Protection": "1; mode=block",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
    "Content-Security-Policy": (
        "default-src 'self' 'unsafe-inline' 'unsafe-eval'; "
        "media-src 'self' blob:; "
        "frame-src 'self' http://127.0.0.1:* http://localhost:*"
    ),
}
