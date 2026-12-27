"""Global Windows Spotlight-Style Voice/Command Bar (Plan 18 #5).

Provides:
- Headless-testable stream frame parser & dispatcher (``send_spotlight_command``)
- Safe Windows global hotkey helper (``register_global_hotkey`` /
  ``unregister_global_hotkey``) for ``Ctrl+Alt+Space`` (no-ops cleanly on
  non-Windows or hotkey conflict)
- Frameless, always-on-top Tkinter Spotlight bar (``SpotlightBar``) streaming
  from ``/v1/ultron/reply/stream`` with inline ``Apply`` / ``Dismiss`` actions.

Run standalone: ``python -m ultron.desktop.spotlight_bar``
"""

from __future__ import annotations

import json
import sys
import threading
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable

EVENT_MARK = "\x1e"

# Win32 RegisterHotKey constants
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
VK_SPACE = 0x20
SPOTLIGHT_HOTKEY_ID = 0x554C  # 'UL'


@dataclass
class SpotlightResult:
    text: str = ""
    actions: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None


def parse_spotlight_stream_lines(raw_text: str) -> SpotlightResult:
    """Parse plain text interleaved with ``\\x1e{json}\\n`` control frames."""
    res = SpotlightResult()
    buf = raw_text
    while buf:
        idx = buf.find(EVENT_MARK)
        if idx == -1:
            res.text += buf
            break
        if idx > 0:
            res.text += buf[:idx]
            buf = buf[idx:]
        nl = buf.find("\n")
        if nl == -1:
            frame_raw = buf[1:]
            buf = ""
        else:
            frame_raw = buf[1:nl]
            buf = buf[nl + 1 :]
        try:
            ev = json.loads(frame_raw.strip())
            if isinstance(ev, dict):
                kind = ev.get("type") or ev.get("event")
                if kind == "daypilot_action" or (
                    "action_id" in ev and "action_type" in ev
                ):
                    res.actions.append(ev)
                elif kind == "error" or "error" in ev:
                    res.error = str(ev.get("message") or ev.get("error") or "Error")
        except Exception:
            continue
    res.text = res.text.strip()
    return res


def send_spotlight_command(
    prompt: str,
    *,
    base_url: str = "http://127.0.0.1:8000",
    api_key: str = "",
    timeout: float = 20.0,
) -> SpotlightResult:
    """Send a prompt to ``/v1/ultron/reply/stream`` and parse text + actions."""
    clean = (prompt or "").strip()
    if not clean:
        return SpotlightResult()
    payload = json.dumps(
        {
            "conversation_id": "spotlight-bar",
            "messages": [{"role": "user", "content": clean}],
            "events": True,
            "spoken": False,
            "context": {"route": "desktop-spotlight", "screen": "Windows Spotlight"},
        }
    ).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/v1/ultron/reply/stream",
        data=payload,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            raw = resp.read().decode("utf-8", errors="replace")
        return parse_spotlight_stream_lines(raw)
    except Exception as exc:
        return SpotlightResult(error=str(exc))


def apply_spotlight_action(
    action_id: str,
    action_type: str = "action",
    *,
    base_url: str = "http://127.0.0.1:8000",
    api_key: str = "",
) -> bool:
    """Apply a pending DayPilot action from the Spotlight bar."""
    endpoint = (
        "/v1/daypilot/actions/apply-plan"
        if action_type == "propose_day_plan"
        else "/v1/daypilot/actions/apply"
    )
    payload = json.dumps({"action_id": action_id}).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}{endpoint}",
        data=payload,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:  # noqa: S310
            return 200 <= resp.status < 300
    except Exception:
        return False


def register_global_hotkey(
    hotkey_id: int = SPOTLIGHT_HOTKEY_ID,
    modifiers: int = MOD_CONTROL | MOD_ALT,
    vk: int = VK_SPACE,
) -> bool:
    """Register ``Ctrl+Alt+Space`` on Windows; returns False on conflict/non-Win."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        return bool(ctypes.windll.user32.RegisterHotKey(None, hotkey_id, modifiers, vk))
    except Exception:
        return False


def unregister_global_hotkey(hotkey_id: int = SPOTLIGHT_HOTKEY_ID) -> None:
    """Unregister global Windows hotkey safely on exit."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        ctypes.windll.user32.UnregisterHotKey(None, hotkey_id)
    except Exception:
        pass


class SpotlightBar:
    """Frameless always-on-top mini command bar for Windows."""

    def __init__(
        self,
        *,
        base_url: str = "http://127.0.0.1:8000",
        api_key: str = "",
        on_close: Callable[[], None] | None = None,
    ) -> None:
        self.base_url = base_url
        self.api_key = api_key
        self.on_close = on_close
        self._root: Any = None
        self._entry: Any = None
        self._output: Any = None
        self._action_frame: Any = None
        self._pending_action: dict[str, Any] | None = None

    def show(self) -> None:
        import tkinter as tk

        if self._root is None:
            root = tk.Tk()
            root.title("Ultron Spotlight")
            root.overrideredirect(True)
            root.attributes("-topmost", True)
            root.configure(bg="#15080c")
            w, h = 580, 170
            sw = root.winfo_screenwidth()
            x = max(40, (sw - w) // 2)
            y = 140
            root.geometry(f"{w}x{h}+{x}+{y}")

            border = tk.Frame(root, bg="#e11d48", padx=1, pady=1)
            border.pack(fill="both", expand=True)
            inner = tk.Frame(border, bg="#15080c", padx=14, pady=12)
            inner.pack(fill="both", expand=True)

            entry = tk.Entry(
                inner,
                bg="#231016",
                fg="#fdf2f4",
                insertbackground="#fb7185",
                relief="flat",
                font=("Segoe UI", 12),
            )
            entry.pack(fill="x", ipady=7)
            entry.insert(0, "")
            entry.bind("<Return>", lambda _e: self._submit())
            entry.bind("<Escape>", lambda _e: self.hide())

            out = tk.Label(
                inner,
                text="Ask Ultron anything or say 'Add gym 6-7 PM' · Esc to hide",
                bg="#15080c",
                fg="#c9a5ae",
                justify="left",
                anchor="w",
                wraplength=540,
                font=("Segoe UI", 9),
            )
            out.pack(fill="x", pady=(8, 4))

            act_frame = tk.Frame(inner, bg="#15080c")
            act_frame.pack(fill="x")

            self._root = root
            self._entry = entry
            self._output = out
            self._action_frame = act_frame

        self._root.deiconify()
        self._root.lift()
        self._entry.focus_force()

    def hide(self) -> None:
        if self._root is not None:
            self._root.withdraw()
        if self.on_close:
            self.on_close()

    def _submit(self) -> None:
        if self._entry is None or self._output is None:
            return
        prompt = self._entry.get().strip()
        if not prompt:
            return
        self._entry.delete(0, "end")
        self._output.configure(text="Thinking…")
        for child in self._action_frame.winfo_children():
            child.destroy()

        def _worker() -> None:
            res = send_spotlight_command(
                prompt, base_url=self.base_url, api_key=self.api_key
            )
            if self._root is not None:
                self._root.after(0, lambda: self._render_result(res))

        threading.Thread(target=_worker, daemon=True).start()

    def _render_result(self, res: SpotlightResult) -> None:
        import tkinter as tk

        if res.error:
            self._output.configure(text=f"Error: {res.error}")
            return
        self._output.configure(text=(res.text or "Done.")[:280])
        if res.actions:
            act = res.actions[0]
            self._pending_action = act
            btn = tk.Button(
                self._action_frame,
                text=f"Apply: {act.get('title', 'Action')}",
                bg="#e11d48",
                fg="#ffffff",
                relief="flat",
                padx=10,
                pady=3,
                command=self._apply_pending,
            )
            btn.pack(side="left", padx=(0, 8))

    def _apply_pending(self) -> None:
        if not self._pending_action:
            return
        ok = apply_spotlight_action(
            str(self._pending_action.get("action_id", "")),
            str(self._pending_action.get("action_type", "action")),
            base_url=self.base_url,
            api_key=self.api_key,
        )
        self._output.configure(text="Applied!" if ok else "Failed to apply action.")
        for child in self._action_frame.winfo_children():
            child.destroy()
        self._pending_action = None


def main() -> None:
    bar = SpotlightBar()
    bar.show()
    if bar._root is not None:
        bar._root.mainloop()


if __name__ == "__main__":
    main()
