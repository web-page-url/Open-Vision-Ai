"""Ultron desktop app: a tray icon that keeps Ultron running in the background
and always listening for "Ultron".

Run:  .venv\\Scripts\\pythonw.exe -m ultron.ultron_desktop   (Windows)
      .venv/bin/python -m ultron.ultron_desktop            (Linux)
(the tray menu can also make it start at login).

Privacy by design:
- Microphone audio never leaves this PC. The wake word (openWakeWord) and
  speech-to-text (faster-whisper) both run locally. Only the sentence you say
  after "Ultron" is sent, as text, to the Ultron server on 127.0.0.1.
- After a reply Ultron listens for a follow-up for a few seconds only, so
  nearby conversation isn't transcribed and sent to the cloud.
- "Private voice" in the tray speaks with the offline Windows voice (espeak-ng on
  Linux), so reply text isn't sent to Microsoft's online neural voice either.
- The mic pauses while the HUD page is listening (no double answers), and
  "Listening" in the tray turns it off completely.
"""

from __future__ import annotations

import collections
import ctypes
import json
import logging
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import urlparse

import httpx
import numpy as np

from ultron import first_run, voice_id
from ultron.core.paths import get_config_dir
from ultron.personas import (
    DEFAULT_PERSONA_ID,
    PERSONAS,
    Persona,
    get_active_persona,
    get_persona,
    get_summon_any,
    list_personas,
    match_wake_persona,
    scrub_identity,
    set_active_persona_id,
    set_summon_any,
    strip_wake_prefix,
)
from ultron.server.browser_control import LINUX_BROWSERS

ROOT = Path(__file__).resolve().parents[2]
HOME_DIR = get_config_dir()
KEYS = HOME_DIR / "cloud-keys.env"
SETTINGS = HOME_DIR / "desktop.json"
API = "http://127.0.0.1:8000"
HUD_PORT = 5173  # ensure_services moves API/HUD to free ports if other apps hold these
HUD = "http://localhost:5173/ultron"  # vite binds IPv6 localhost; 127.0.0.1 gives a network error
SR = 16000
CHUNK = 1280  # 80 ms, openWakeWord's frame size
NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
IS_WIN = sys.platform == "win32"
AUTOSTART = (
    Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    / "autostart"
    / "ultron.desktop"
)  # Linux: the freedesktop login-autostart entry

log = logging.getLogger("ultron.desktop")

_DEFAULTS = {
    "listening": True,
    "ollama_autostart": False,
    "private_voice": False,
    "mic": "",
    "voice": "",  # "" = Ultron voice
    "wake_threshold": 0.5,
    "follow_up_s": 8,
    "pause_s": 1.1,
}
_HALLUCINATION = re.compile(
    r"^\W*(thank you|thanks for watching|you|bye|\.+|okay)\W*$", re.I
)
_STOP = re.compile(
    r"^\W*(stop|wait|enough|quiet|shut up|cancel|ruko|bas|chup)\b\W*$", re.I
)
_ULTRON = PERSONAS[DEFAULT_PERSONA_ID].wake_core_pattern
_WAKE_PREFIX = PERSONAS[DEFAULT_PERSONA_ID].wake_prefix_re
_WAKE_ANY = PERSONAS[DEFAULT_PERSONA_ID].wake_any_re
_STT_HINTS = (
    "Ultron, Jarvis, Friday, Vision, Edith, Jocasta, Karen, "
    "bug bounty, recon, scope, findings, Telegram, Gmail, calendar, reminder, YouTube, Chrome."
)
_VIRTUAL = re.compile(
    r"virtual|oculus|vad|stereo mix|sound mapper|hands-free|cable|voicemeeter", re.I
)


# -- settings / environment --------------------------------------------------------


def load_settings() -> dict:
    try:
        s = {**_DEFAULTS, **json.loads(SETTINGS.read_text(encoding="utf-8"))}
        if s["voice"] == "en-GB-RyanNeural":  # the old Ultron voice -> Ultron's
            s["voice"] = ""
        return s
    except (OSError, ValueError):
        return dict(_DEFAULTS)


def save_settings(s: dict) -> None:
    SETTINGS.write_text(json.dumps(s, indent=1), encoding="utf-8")


def load_env() -> None:
    """Same environment as 'Start Ultron.cmd' (keys stay in memory, never logged)."""
    for k, v in {
        "OMNIROUTE_SERVER_HOST": "127.0.0.1",
        "ULTRON_NUM_CTX": "8192",
        "ULTRON_NUM_GPU": "999",
        "UV_NO_SYNC": "1",
    }.items():
        os.environ.setdefault(k, v)
    os.environ["PATH"] += os.pathsep + r"C:\Program Files\eSpeak NG"
    try:
        for line in KEYS.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                v = v.strip()
                # quoted values lose their quotes, as in serve._load_cloud_env()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                    v = v[1:-1]
                if v:
                    os.environ[k.strip()] = v
    except OSError:
        log.warning("No key file at %s", KEYS)


def _port_open(port: int) -> bool:
    # "localhost" resolves to both ::1 and 127.0.0.1, so this sees a server
    # bound to either family. Vite (the HUD) binds IPv6 localhost only, so a
    # 127.0.0.1-only check would wrongly report it down and open a dead URL.
    try:
        socket.create_connection(("localhost", port), 0.5).close()
        return True
    except OSError:
        return False


_CHILDREN: list[subprocess.Popen] = []


def _is_ultron(port: int) -> bool:
    try:
        return (
            "available"
            in httpx.get(f"http://127.0.0.1:{port}/v1/speech/health", timeout=2).json()
        )
    except (httpx.HTTPError, ValueError, TypeError):
        return False


def _is_hud(port: int) -> bool:
    try:
        return (
            "<title>Ultron</title>"
            in httpx.get(f"http://localhost:{port}/", timeout=2).text
        )
    except httpx.HTTPError:
        return False


def _pick_port(first: int, ours, env: str) -> int:
    """`first`, unless another app already holds it: then the next free port. `env` pins it."""
    if os.environ.get(env, "").isdigit():
        return int(os.environ[env])
    for port in range(first, first + 10):
        if not _port_open(port) or ours(port):
            return port
    return first


def _api_port() -> int:
    return _pick_port(8000, _is_ultron, "ULTRON_API_PORT")


def _uses_local_omniroute() -> bool:
    """False when OMNIROUTE_URL points elsewhere or ULTRON_PROVIDER skips OmniRoute."""
    if os.environ.get("ULTRON_PROVIDER"):
        return False
    url = urlparse(os.environ.get("OMNIROUTE_URL", "http://127.0.0.1:20128"))
    return url.hostname in ("127.0.0.1", "localhost", "::1") and url.port == 20128


def _stt_language() -> str:
    return os.environ.get("ULTRON_STT_LANGUAGE", "").strip().lower() or "en"


def _omniroute_cmd() -> str | None:
    """OmniRoute's launcher (npm's global install), or None when it isn't installed."""
    appdata = os.environ.get("APPDATA")
    if appdata and (npm := Path(appdata) / "npm" / "omniroute.cmd").exists():
        return str(npm)
    return shutil.which("omniroute")


_LOOPBACK = ("127.0.0.1", "localhost", "::1", "0.0.0.0")


def _ollama_cmd() -> str | None:
    """Ollama's launcher: on PATH, or in the folder its installer picks by default —
    that installer does not always add PATH, and a switch that silently does nothing
    because of that is worse than no switch."""
    if found := shutil.which("ollama"):
        return found
    local = os.environ.get("LOCALAPPDATA")
    if local:
        exe = Path(local) / "Programs" / "Ollama" / "ollama.exe"
        if exe.exists():
            return str(exe)
    return None


def _is_local_ollama(url: str) -> bool:
    """An Ollama on this PC, which is the only one this program can start."""
    return urlparse(url).hostname in _LOOPBACK


def _ollama_answers(url: str) -> bool:
    try:
        return httpx.get(f"{url}/api/tags", timeout=1.5).is_success
    except httpx.HTTPError:
        return False


def ensure_ollama(url: str, enabled: bool, out) -> str | None:  # noqa: ANN001
    """Start Ollama for the local model, when the user asked for it. Returns a plain
    problem for the tray, or None.

    Off unless desktop.json says so: Ultron starting a service nobody asked for is
    indistinguishable from a fault. It is already on for most Windows installs —
    Ollama's own installer adds itself to the Run key — so this matters for the PCs
    where it was turned off, or installed from a zip."""
    if not enabled or _ollama_answers(url):
        return None
    if not _is_local_ollama(url):
        log.info("Ollama is at %s, another machine: not starting it here", url)
        return None
    cmd = _ollama_cmd()
    if cmd is None:
        log.warning("Ollama isn't installed, so the local model can't be started")
        return (
            "Ollama isn't installed: the local model needs https://ollama.com/download"
        )
    log.info("Starting Ollama")
    if _spawn("Ollama", [cmd, "serve"], out, Path.home()) is None:
        return "Ollama didn't start: the local model stays off until it does"
    return None


def _ultron_cmd() -> list[str]:
    """Runs Ultron's CLI: never ultron.exe, which Smart App Control blocks (#46).
    Windows keeps its fixed venv path; elsewhere the running interpreter is the venv's."""
    exe = str(ROOT / ".venv" / "Scripts" / "python.exe") if IS_WIN else sys.executable
    return [exe, "-m", "ultron.cli"]


def _spawn(what: str, cmd: list[str], out, cwd: Path) -> subprocess.Popen | None:  # noqa: ANN001
    """Start a hidden background service. A failure is logged and returns None: one
    service that can't start must not stop the others (or the tray) from coming up."""
    try:
        proc = subprocess.Popen(
            cmd,  # nosemgrep
            cwd=cwd,
            stdout=out,
            stderr=out,
            creationflags=NOWIN,
        )
    except OSError as e:
        log.error("Could not start %s (%s): %s", what, cmd[0], e)
        return None
    _CHILDREN.append(proc)
    return proc


def ensure_services() -> list[str]:
    """Start OmniRoute and the Ultron server (hidden) unless already running.

    Never raises for a service that can't start. Each one is logged and returned as a
    short, plain problem, so the app still comes up (on the local model if need be)
    and can say what is wrong."""
    global API, HUD, HUD_PORT
    problems: list[str] = []
    out = open(HOME_DIR / "desktop-services.log", "ab")  # noqa: SIM115 -- lives as long as the children
    want_omni = _uses_local_omniroute() and not _port_open(20128)
    if want_omni:
        omni = _omniroute_cmd()
        if omni is None:
            log.warning(
                "OmniRoute isn't installed and no ULTRON_PROVIDER is set, so Ultron "
                "answers from the local model only. Run '%s' to pick a cloud "
                "provider, or install OmniRoute (npm install -g omniroute).",
                first_run.SETUP_HINT,
            )
            problems.append("No cloud brain set up: answering from the local model")
            want_omni = False
        else:
            log.info("Starting OmniRoute")
            omni_proc = _spawn("OmniRoute", [omni, "--no-open"], out, Path.home())
            if omni_proc is None:
                problems.append(
                    "OmniRoute didn't start: answering from the local model"
                )
                want_omni = False
            else:
                # Wait for OmniRoute to bind port 20128 before spawning `ultron serve`,
                # otherwise `ultron serve` can probe 20128 while Node is still booting
                # (~5-8s) and exit with "No inference engine available" when Ollama is off.
                deadline = time.monotonic() + 20.0
                while time.monotonic() < deadline:
                    if _port_open(20128):
                        log.info("OmniRoute ready on port 20128")
                        break
                    if omni_proc.poll() is not None:
                        log.warning(
                            "OmniRoute exited early (code %s)", omni_proc.returncode
                        )
                        want_omni = False
                        break
                    time.sleep(0.25)
    # Before the server, so the first reply already has a model to fall back to.
    problem = ensure_ollama(
        first_run.ollama_url(), bool(load_settings().get("ollama_autostart")), out
    )
    if problem:
        problems.append(problem)
    port = _api_port()
    API = f"http://127.0.0.1:{port}"
    HUD_PORT = _pick_port(5173, _is_hud, "ULTRON_HUD_PORT")
    HUD = f"http://localhost:{HUD_PORT}/ultron"
    if (port, HUD_PORT) != (8000, 5173):
        log.info(
            "Default ports are used by another app; Ultron uses API %d, HUD %d",
            port,
            HUD_PORT,
        )
    # The server runs straight from Ultron's own Python: `ultron gui` would start it
    # through `uv`, which isn't installed everywhere ("uv is required"), so the HUD
    # alone goes through `ultron gui --no-server`.
    server = None
    if not _port_open(port):
        log.info("Starting Ultron server")
        server = _spawn(
            "the Ultron server",
            [*_ultron_cmd(), "serve", "--port", str(port)],
            out,
            ROOT,
        )
        if server is None:
            problems.append("The Ultron server didn't start")
            return problems
    if not _is_hud(HUD_PORT):
        log.info("Starting Ultron HUD")
        hud_cmd = [*_ultron_cmd(), "gui", "--no-browser", "--no-server"]
        hud_cmd += ["--api-port", str(port)]
        hud_cmd += ["--frontend-port", str(HUD_PORT)]
        if _spawn("the Ultron HUD", hud_cmd, out, ROOT) is None:
            problems.append("The Ultron window (HUD) didn't start")
    for _ in range(180):
        if server is not None and server.poll() is not None:
            log.error(
                "The Ultron server stopped while starting (exit code %s); "
                "its output is in desktop-services.log",
                server.returncode,
            )
            problems.append("The Ultron server stopped while starting")
            return problems
        if (not want_omni or _port_open(20128)) and _port_open(port):
            return problems
        time.sleep(1)
    log.warning("Services did not come up in time")
    if not _port_open(port):
        problems.append("The Ultron server didn't come up within 3 minutes")
    else:
        problems.append("OmniRoute didn't come up within 3 minutes")
    return problems


def stop_server() -> None:
    """Stop Ultron's own server on its port (to load new code), whoever started it."""
    import psutil

    port = int(API.rsplit(":", 1)[1])
    for c in psutil.net_connections("tcp"):
        if c.laddr and c.laddr.port == port and c.status == "LISTEN" and c.pid:
            try:
                proc = psutil.Process(c.pid)
                if "ultron.cli" in " ".join(proc.cmdline()):  # never another app's
                    for parent in proc.parents():  # the venv launcher above it
                        if "ultron.cli" in " ".join(parent.cmdline()):
                            parent.terminate()
                    for child in proc.children(recursive=True):  # e.g. a self-dev agent
                        child.terminate()
                    proc.terminate()
            except psutil.Error:
                pass


def stop_services() -> None:
    import psutil

    for p in _CHILDREN:
        try:
            for c in psutil.Process(p.pid).children(recursive=True):
                c.terminate()
            p.terminate()
        except psutil.Error:
            pass


def set_autostart(on: bool) -> None:
    if not IS_WIN:
        if on:
            AUTOSTART.parent.mkdir(parents=True, exist_ok=True)
            AUTOSTART.write_text(
                "[Desktop Entry]\nType=Application\nName=Ultron\n"
                f'Exec="{sys.executable}" -m ultron.ultron_desktop\n'
            )
        else:
            AUTOSTART.unlink(missing_ok=True)
        return
    import winreg

    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
        if on:
            exe = ROOT / ".venv" / "Scripts" / "pythonw.exe"
            winreg.SetValueEx(
                k, "Ultron", 0, winreg.REG_SZ, f'"{exe}" -m ultron.ultron_desktop'
            )
        else:
            try:
                winreg.DeleteValue(k, "Ultron")
            except FileNotFoundError:
                pass


def autostart_on() -> bool:
    if not IS_WIN:
        return AUTOSTART.is_file()
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            winreg.QueryValueEx(k, "Ultron")
            return True
    except OSError:
        return False


# -- presence ------------------------------------------------------------------------------


def report_state(state: str) -> None:
    """Tell the API our voice state, so the humanoid look in the Ultron window follows it."""

    def post():
        try:
            httpx.post(f"{API}/v1/ultron/presence", json={"state": state}, timeout=2)
        except Exception:
            pass

    threading.Thread(target=post, daemon=True).start()


def owner_voice(audio: np.ndarray) -> bool:
    """Ask the server whether the owner said this. Unlike the local voice_id check,
    it refuses a clip too short to judge while a send or PC action waits for a yes (#81)."""
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    try:
        r = httpx.post(
            f"{API}/v1/ultron/voice/check",
            params={"rate": SR, "conv": "desktop"},
            content=pcm,
            headers={"Content-Type": "application/octet-stream"},
            timeout=5,
        )
        r.raise_for_status()
        return r.json().get("owner") is not False
    except Exception as exc:
        log.warning("Voice check failed, checking locally: %s", exc)
        return voice_id.is_owner(audio)


# -- voice out ------------------------------------------------------------------------

# PortAudio is reset after a mic error; playback must not run while that happens.
AUDIO_LOCK = threading.Lock()


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9']+", text.lower()) if len(w) > 2]


def is_echo(heard: str, said: list[str]) -> bool:
    """Most of what was heard is words Ultron just spoke."""
    words, spoken = _words(heard), set(_words(" ".join(said)))
    return len(words) >= 2 and sum(w in spoken for w in words) >= 0.7 * len(words)


def is_barge_in(heard: str, said: list[str]) -> bool:
    """The user talking over Ultron: 3+ real words, under 30% of them its own. Whisper
    invents words from short noise ("I'm sorry, I'm sorry"), so two isn't enough."""
    words, spoken = _words(heard), set(_words(" ".join(said)))
    return len(words) >= 3 and sum(w in spoken for w in words) < 0.3 * len(words)


class Mouth:
    """Speaks sentences in order on its own thread; stop() cuts it off at once."""

    def __init__(self, settings: dict, persona_fn=None):
        self.s = settings
        self._persona_fn = persona_fn or get_active_persona
        self.q: queue.Queue[tuple[int, str, str | None]] = queue.Queue()
        # Sentences are synthesized one ahead of playback, so there's no gap between them.
        self.ready: queue.Queue[tuple[int, str, object, str | None]] = queue.Queue()
        self.gen = 0
        self.busy = False
        self.last_spoke = 0.0
        self.said: collections.deque = collections.deque(maxlen=8)  # (time, sentence)
        self._sapi = None
        self._sapi_persona_id: str | None = None
        from ultron import ultron_voice

        ultron_voice.warm()  # so the first reply isn't held up by scipy's import
        threading.Thread(target=self._synth, daemon=True, name="ultron-voice").start()
        threading.Thread(target=self._loop, daemon=True, name="ultron-mouth").start()

    def say(self, text: str, persona_id: str | None = None) -> None:
        # A letter or digit in any script: Russian or Hindi replies were dropped (#160).
        if re.search(r"[^\W_]", text):
            self.q.put((self.gen, text, persona_id))

    def stop(self) -> None:
        import sounddevice as sd

        self.gen += 1
        sd.stop()
        if self._sapi is not None:
            try:
                self._sapi.Speak("", 3)  # SVSFlagsAsync | SVSFPurgeBeforeSpeak
            except Exception:
                pass

    def echo(self, heard: str) -> bool:
        """True when the mic only caught our own recent words (the desktop mic has no echo cancelling)."""
        return is_echo(heard, [t for at, t in self.said if time.time() - at < 20])

    @property
    def speaking(self) -> bool:
        return self.busy or not self.q.empty() or not self.ready.empty()

    def _edge(self, text: str, persona_id: str | None = None) -> np.ndarray | None:
        from ultron import ultron_voice

        p = get_persona(persona_id) if persona_id else self._persona_fn()
        return ultron_voice.synth(
            text, self.s.get("voice") or None, persona_id=p.id
        )

    def _pick_sapi_voice(self, p: Persona) -> None:
        """Select an installed Windows SAPI voice matching persona gender/locale."""
        if self._sapi is None or self._sapi_persona_id == p.id:
            return
        self._sapi_persona_id = p.id
        try:
            voices = list(self._sapi.GetVoices())
            best, best_score = None, -1
            for v in voices:
                desc = (v.GetDescription() or "").lower()
                gender = (v.GetAttribute("Gender") or "").lower()
                lang = (v.GetAttribute("Language") or "").lower()
                score = 0
                if gender == p.sapi_gender.lower():
                    score += 10
                elif (
                    p.sapi_gender == "Female"
                    and any(
                        n in desc
                        for n in ("zira", "hazel", "susan", "eva", "jenny", "aria")
                    )
                ) or (
                    p.sapi_gender == "Male"
                    and any(n in desc for n in ("david", "george", "mark", "ryan"))
                ):
                    score += 8
                for i, loc in enumerate(p.sapi_locale_hints):
                    if loc.lower() in lang:
                        score += max(1, 4 - i)
                        break
                if score > best_score:
                    best, best_score = v, score
            if best is not None and best_score > 0:
                self._sapi.Voice = best
        except Exception:
            pass

    def _local(self, text: str, gen: int, persona_id: str | None = None) -> None:
        if not IS_WIN:
            espeak = shutil.which("espeak-ng") or shutil.which("espeak")
            if not espeak:
                log.warning("No offline voice: install espeak-ng")
                return
            # text on stdin, so a reply starting with "-" is never read as a flag
            p = subprocess.Popen([espeak], stdin=subprocess.PIPE)
            p.stdin.write(text.encode())
            p.stdin.close()
            while p.poll() is None:
                if gen != self.gen:
                    p.terminate()
                    return
                time.sleep(0.1)
            return
        import comtypes.client

        if self._sapi is None:
            self._sapi = comtypes.client.CreateObject("SAPI.SpVoice")
        p = get_persona(persona_id) if persona_id else self._persona_fn()
        self._pick_sapi_voice(p)
        self._sapi.Speak(text, 1)  # async
        while gen == self.gen and not self._sapi.WaitUntilDone(100):
            pass

    def _synth(self) -> None:
        while True:
            gen, text, pid = self.q.get()
            if gen != self.gen:
                continue
            audio = None
            if not self.s["private_voice"]:
                try:
                    audio = self._edge(text, pid)
                except Exception as exc:
                    log.warning(
                        "Online voice failed (%s); using the offline voice",
                        type(exc).__name__,
                    )
            self.ready.put((gen, text, audio, pid))

    def _loop(self) -> None:
        import sounddevice as sd

        if IS_WIN:
            import comtypes

            comtypes.CoInitialize()
        while True:
            gen, text, audio, pid = self.ready.get()
            if gen != self.gen:
                continue
            self.busy = True
            self.said.append((time.time(), text))
            try:
                if gen == self.gen:
                    if audio is not None:
                        with AUDIO_LOCK:
                            sd.play(*audio)
                            sd.wait()
                    else:
                        self._local(text, gen, pid)
            except Exception:
                log.warning("Speaking failed", exc_info=True)
            finally:
                self.busy = False
                self.last_spoke = time.time()


# -- brain --------------------------------------------------------------------------------


def _persona(text: str, active: Persona | None = None) -> str:
    creator = os.environ.get("ULTRON_CREATOR", "").strip()
    return scrub_identity(text, persona=active, creator=creator)


class Brain:
    SYSTEM = (
        f"{PERSONAS[DEFAULT_PERSONA_ID].system_prompt} "
        + (
            f"Address the user as '{PERSONAS[DEFAULT_PERSONA_ID].call_me_default}'. "
            if PERSONAS[DEFAULT_PERSONA_ID].call_me_default
            else ""
        )
        + "You are speaking out loud: answer in one to three short sentences, no lists or markdown."
    )

    def __init__(self, mouth: Mouth, app: UltronApp | None = None):
        self.mouth = mouth
        self.app = app
        self.history: list[dict] = []

    def reset_history(self) -> None:
        self.history.clear()

    @classmethod
    def system_prompt(cls) -> str:
        return cls.system_prompt_for(PERSONAS[DEFAULT_PERSONA_ID])

    @staticmethod
    def system_prompt_for(p: Persona) -> str:
        base = (
            f"{p.system_prompt} "
            + (f"Address the user as '{p.call_me_default}'. " if p.call_me_default else "")
            + "You are speaking out loud: answer in one to three short sentences, no lists or markdown."
        )
        reply_language = os.environ.get("ULTRON_REPLY_LANGUAGE", "").strip()
        if not reply_language:
            return base
        return f"{base} Always reply in {reply_language}, whatever language the request is in."

    def ask(self, text: str, on_text=None) -> str:
        p = self.app.persona if self.app is not None else get_active_persona()
        system_msg = self.system_prompt_for(p)
        self.history.append({"role": "user", "content": text})
        messages = [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": p.few_shot_q},
            {"role": "assistant", "content": p.few_shot_a},
            *self.history[-12:],
        ]
        gen = self.mouth.gen
        full = pending = frame_buf = ""
        try:
            with httpx.stream(
                "POST",
                f"{API}/v1/ultron/reply/stream",
                timeout=180,
                json={
                    "conversation_id": "desktop",
                    "messages": messages,
                    "events": True,
                    "spoken": True,
                },
            ) as r:
                r.raise_for_status()
                for delta in r.iter_text():
                    if gen != self.mouth.gen:  # interrupted
                        break
                    frame_buf += delta
                    # Split optional \x1e{json}\n event frames from spoken text
                    while "\x1e" in frame_buf:
                        pre, rest = frame_buf.split("\x1e", 1)
                        if pre:
                            full += pre
                            pending += pre
                        if "\n" not in rest:
                            frame_buf = "\x1e" + rest
                            break
                        raw_ev, frame_buf = rest.split("\n", 1)
                        try:
                            ev = json.loads(raw_ev)
                        except ValueError:
                            ev = None
                        if isinstance(ev, dict):
                            if ev.get("type") == "speaker_end" and pending.strip():
                                self.mouth.say(_persona(pending, p), persona_id=p.id)
                                pending = ""
                            elif ev.get("type") == "persona" and isinstance(ev.get("id"), str):
                                if pending.strip():
                                    self.mouth.say(_persona(pending, p), persona_id=p.id)
                                    pending = ""
                                next_p = get_persona(ev["id"])
                                if ev.get("persist", True) and self.app is not None and next_p.id != self.app.persona.id:
                                    self.app.set_persona(next_p.id, sync_server=False)
                                p = next_p
                    else:
                        if frame_buf:
                            full += frame_buf
                            pending += frame_buf
                            frame_buf = ""
                    while m := re.match(r"^([\s\S]*?[.!?…।])(\s+)", pending):
                        self.mouth.say(_persona(m.group(1), p), persona_id=p.id)
                        pending = pending[m.end() :]
        except Exception as exc:
            log.warning("Brain request failed: %s", exc)
            full = full or p.error_reply
            pending = pending or full
        if gen == self.mouth.gen and pending.strip():
            self.mouth.say(_persona(pending, p), persona_id=p.id)
        # History goes back to the cloud, so it keeps "my creator" (no name).
        self.history.append({"role": "assistant", "content": full.strip()})
        return full


# -- ears ------------------------------------------------------------------------------------


def _mic_api() -> int:
    """The audio API whose mics are listed: MME on Windows, PortAudio's default elsewhere."""
    import sounddevice as sd

    if not IS_WIN:
        return sd.default.hostapi
    return next(i for i, h in enumerate(sd.query_hostapis()) if h["name"] == "MME")


def pick_mic(wanted: str) -> int | None:
    import sounddevice as sd

    mme = _mic_api()
    mics = [
        (i, d["name"])
        for i, d in enumerate(sd.query_devices())
        if d["max_input_channels"] > 0 and d["hostapi"] == mme
    ]
    if wanted:
        hit = next((i for i, n in mics if wanted.lower() in n.lower()), None)
        if hit is not None:
            return hit
    default = sd.default.device[0]
    if (
        default is not None
        and default >= 0
        and not _VIRTUAL.search(sd.query_devices(default)["name"])
    ):
        return default
    return next((i for i, n in mics if not _VIRTUAL.search(n)), None)


def list_mics() -> list[str]:
    import sounddevice as sd

    mme = _mic_api()
    return [
        d["name"]
        for d in sd.query_devices()
        if d["max_input_channels"] > 0
        and d["hostapi"] == mme
        and not _VIRTUAL.search(d["name"])
    ]


# "Learn my voice" opens the voice setup in the window (recording there, never by ear:
# by ear it learned Ultron's own prompts). The server answers it and "forget my voice".
_LEARN = re.compile(r"\b(learn|train on|record|set up|remember) my voice\b", re.I)


class Ears:
    def __init__(self, app: UltronApp):
        self.app = app
        self.restart = threading.Event()

    def _models(self):
        from faster_whisper import WhisperModel

        # No ready-made offline "Ultron" detector exists, so a tiny Whisper model checks the
        # first moment of every burst of speech (~0.3 s on an idle CPU), then base.en hears the rest.
        wake = WhisperModel("tiny.en", device="cpu", compute_type="int8", cpu_threads=2)
        stt = WhisperModel(
            os.environ.get("ULTRON_DESKTOP_STT", "base.en"),
            device="cpu",
            compute_type="int8",
        )
        return wake, stt

    @staticmethod
    def burst_text(
        wake,
        audio: np.ndarray,
        hotwords: str | None = None,
    ) -> str:
        segs, _ = wake.transcribe(
            audio,
            language="en",
            beam_size=1,
            hotwords=hotwords,
            without_timestamps=True,
        )
        heard = " ".join(seg.text for seg in segs)
        log.info("Burst: %r", heard.strip()[:80])
        return heard

    @classmethod
    def is_wake(
        cls,
        wake,
        audio: np.ndarray,
        active_persona: Persona | None = None,
        summon_any: bool = True,
    ) -> Persona | None:
        p = active_persona or get_active_persona()
        hotwords = (
            ", ".join(item.stt_hotwords for item in list_personas())
            if summon_any
            else p.stt_hotwords
        )
        heard = cls.burst_text(wake, audio, hotwords=hotwords)
        matched = (
            match_wake_persona(heard, preferred_id=p.id)
            if summon_any
            else (p if p.matches_wake(heard) else None)
        )
        log.info(
            "Wake check: %r -> %s",
            heard.strip()[:80],
            f"WAKE({matched.id})" if matched else "no",
        )
        return matched

    def run(self) -> None:
        import sounddevice as sd

        wake, stt = self._models()
        log.info("Ears ready")
        voice_id.ensure_model()  # first start: fetch it now, for the voice setup
        while True:
            self.restart.clear()
            dev = pick_mic(self.app.s["mic"])
            try:
                with sd.InputStream(
                    samplerate=SR,
                    channels=1,
                    dtype="int16",
                    blocksize=CHUNK,
                    device=dev,
                ) as stream:
                    log.info(
                        "Listening on %s",
                        sd.query_devices(dev)["name"]
                        if dev is not None
                        else "default mic",
                    )
                    self._loop(stream, wake, stt)
            except Exception:
                log.warning("Microphone error; retrying in 5 s", exc_info=True)
                self.app.set_state("error")
                time.sleep(5)
                # A dead stream (device reset, sleep, a mic unplugged) leaves PortAudio in a bad
                # state; reopening on top of it can corrupt memory and kill the app. Start it fresh.
                try:
                    with AUDIO_LOCK:
                        sd._terminate()
                        sd._initialize()
                except Exception:
                    log.warning("Audio reset failed", exc_info=True)

    def _loop(self, stream, wake, stt) -> None:
        s = self.app.s
        mouth = self.app.mouth
        noise = 300.0
        # The 0.4 s before the trigger: the soft start of "Ul-tron" is under the
        # loudness bar, and Whisper hears nothing without it.
        pre: collections.deque = collections.deque(maxlen=5)
        while not self.restart.is_set():
            chunk = stream.read(CHUNK)[0][:, 0]
            if not s["listening"] or self.app.hud_listening:
                self.app.set_state("paused")
                continue
            level = float(np.sqrt(np.mean(chunk.astype(np.float32) ** 2)))
            follow = (
                not mouth.speaking
                and time.time() - mouth.last_spoke < s["follow_up_s"]
                and self.app.conversing
            )
            # While Ultron talks (and for the room's echo just after) its own voice reaches the
            # mic, so only a much louder voice counts.
            echoing = mouth.speaking or time.time() - mouth.last_spoke < 0.6
            loud = level > max(noise * (6 if echoing else 3), 500)
            if follow and loud:
                self.app.set_state("hearing")
                self._hear(stream, stt, [*pre, chunk], noise, wake_word=False)
                pre.clear()
            elif loud:
                frames, quiet, peak = [chunk], 0, level
                # Up to 1.6 s, or until 0.48 s of silence. Staying in needs a lower bar than
                # getting in: a quiet laptop mic dips below the trigger level mid-word.
                while len(frames) < 20 and quiet < 6:
                    c = stream.read(CHUNK)[0][:, 0]
                    frames.append(c)
                    lv = float(np.sqrt(np.mean(c.astype(np.float32) ** 2)))
                    peak = max(peak, lv)
                    quiet = quiet + 1 if lv < max(noise * 1.8, 250) else 0
                audio = np.concatenate([*pre, *frames]).astype(np.float32) / 32768.0
                audio = np.concatenate(
                    [audio, np.zeros(SR // 4, np.float32)]
                )  # Whisper mishears clipped endings
                log.info(
                    "Wake burst %.2fs, peak %.0f, noise %.0f",
                    len(audio) / SR,
                    peak,
                    noise,
                )
                frames = [*pre, *frames]
                pre.clear()
                p_active = self.app.persona
                hotwords = (
                    ", ".join(item.stt_hotwords for item in list_personas())
                    if self.app.summon_any
                    else p_active.stt_hotwords
                )
                heard = self.burst_text(wake, audio, hotwords=hotwords)
                matched = (
                    match_wake_persona(heard, preferred_id=p_active.id)
                    if self.app.summon_any
                    else (p_active if p_active.matches_wake(heard) else None)
                )
                if matched is not None and voice_id.is_owner(audio):
                    mouth.stop()
                    if matched.id != self.app.persona.id:
                        self.app.set_persona(matched.id, sync_server=True)
                    self.app.set_state("hearing")
                    self._hear(stream, stt, frames, noise, wake_word=True)
                elif (
                    mouth.speaking
                    and is_barge_in(
                        heard, [t for at, t in mouth.said if time.time() - at < 20]
                    )
                    and voice_id.is_owner(audio)
                ):
                    # You talked over Ultron: stop and listen, no wake word needed.
                    log.info("Barge-in")
                    mouth.stop()
                    self.app.set_state("hearing")
                    self._hear(stream, stt, frames, noise, wake_word=False)
            else:
                pre.append(chunk)
                noise = noise * 0.98 + level * 0.02 if not mouth.speaking else noise
                self.app.set_state(
                    "speaking" if mouth.speaking else "follow" if follow else "idle"
                )

    def _hear(self, stream, stt, frames, noise, wake_word: bool) -> None:
        s = self.app.s
        start = last_voice = time.time()
        voiced = bool(frames)
        while time.time() - start < 20:
            chunk = stream.read(CHUNK)[0][:, 0]
            frames.append(chunk)
            if float(np.sqrt(np.mean(chunk.astype(np.float32) ** 2))) > max(
                noise * 2.5, 400
            ):
                last_voice, voiced = time.time(), True
            if voiced and time.time() - last_voice > s["pause_s"]:
                break
            if not voiced and time.time() - start > 5:
                self.app.set_state("idle")
                if wake_word:
                    self.app.mouth.say(self.app.persona.ack)
                    self.app.conversing = True
                return
        audio = np.concatenate(frames).astype(np.float32) / 32768.0
        self.app.set_state("thinking")
        # beam 5 + the words Ultron hears most: as fast as greedy here, fewer mishearings
        # ("bug boundary"). For more accuracy set ULTRON_DESKTOP_STT=small (about 4x slower on CPU).
        segs, _ = stt.transcribe(
            audio,
            language=_stt_language(),
            beam_size=5,
            vad_filter=True,
            initial_prompt=_STT_HINTS,
            hotwords=os.environ.get("ULTRON_STT_HOTWORDS", "").strip() or None,
        )
        text = " ".join(seg.text for seg in segs).strip()
        text = strip_wake_prefix(text, self.app.persona)
        log.info("Heard: %s", text[:200])
        if not text or _HALLUCINATION.match(text):
            if wake_word:
                self.app.mouth.say(self.app.persona.ack)
                self.app.conversing = True
            return
        if not owner_voice(audio):
            log.info("Ignored: not the owner's voice")
            return
        if _LEARN.search(text):
            open_hud()
        if self.app.mouth.echo(text):
            log.info("Ignored: Ultron's own voice")
            return
        if _STOP.match(text):
            self.app.mouth.stop()
            self.app.conversing = False
            return
        self.app.conversing = True
        threading.Thread(target=self.app.brain.ask, args=(text,), daemon=True).start()


# -- HUD window + floating widget ------------------------------------------------------------------


def _find_browser() -> Path | None:
    """Edge on Windows, else the first Chromium-family browser on PATH."""
    return next(
        (
            p
            for p in (
                Path(os.environ.get("ProgramFiles(x86)", ""))
                / "Microsoft/Edge/Application/msedge.exe",
                Path(os.environ.get("ProgramFiles", ""))
                / "Microsoft/Edge/Application/msedge.exe",
            )
            if p.is_file()
        ),
        None,
    ) or next(  # Linux: any Chromium-family browser can open the HUD as an app window
        (Path(p) for n in LINUX_BROWSERS if not IS_WIN and (p := shutil.which(n))),
        None,
    )


EDGE = _find_browser()
_HUD_PROC: list[subprocess.Popen] = []  # Linux: the HUD's own browser instance


def _hud_window() -> int:
    """The open HUD app window (Edge, titled just "Ultron"), or 0."""
    if not IS_WIN:
        return 0
    from ctypes import wintypes

    user32, found = ctypes.windll.user32, []

    def check(hwnd, _):
        title, cls = ctypes.create_unicode_buffer(64), ctypes.create_unicode_buffer(64)
        user32.GetWindowTextW(hwnd, title, 64)
        user32.GetClassNameW(hwnd, cls, 64)
        if title.value == "Ultron" and cls.value == "Chrome_WidgetWin_1":
            found.append(hwnd)
        return True

    proc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)(check)
    user32.EnumWindows(proc, 0)
    return found[0] if found else 0


_HUD_LAUNCH_LOCK = threading.Lock()


def _focus_hud() -> bool:
    """Bring an existing HUD window to the front, returning True if one was found."""
    hwnd = _hud_window()
    if not hwnd:
        return False
    user32 = ctypes.windll.user32
    user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    # Windows only lets a background app raise a window right after a key press.
    user32.keybd_event(0x12, 0, 0, 0)  # Alt down
    user32.keybd_event(0x12, 0, 2, 0)  # Alt up
    user32.SetForegroundWindow(hwnd)
    return True


def _acquire_hud_launch_guard() -> int | None:
    """Acquire an in-process lock and Windows named mutex so only one HUD launch runs at once."""
    if not _HUD_LAUNCH_LOCK.acquire(blocking=False):
        return None
    if sys.platform != "win32":
        return 0
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = k32.CreateMutexW(None, False, "Local\\UltronHudOpening")
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        if handle:
            k32.CloseHandle(handle)
        _HUD_LAUNCH_LOCK.release()
        return None
    return handle


def _release_hud_launch_guard(handle: int) -> None:
    try:
        if sys.platform == "win32" and handle:
            ctypes.WinDLL("kernel32", use_last_error=True).CloseHandle(handle)
    finally:
        _HUD_LAUNCH_LOCK.release()


def _launch_app_window(path: str, thread_name: str) -> None:
    """Open *path* in a standalone Edge app window once the HUD web server is up."""

    def go():
        # Wait for Ultron's own HUD. Another app (e.g. a different vite site) may hold
        # the default port, so check the page itself, not just that the port is open.
        base = HUD.rsplit("/ultron", 1)[0]
        url = f"{base}{path}"
        for _ in range(120):
            env = os.environ.get("ULTRON_HUD_PORT", "")
            ports = [int(env)] if env.isdigit() else range(5173, 5183)
            port = next((p for p in ports if _is_hud(p)), None)
            if port:
                url = f"http://localhost:{port}{path}"
                break
            time.sleep(1)
        if EDGE:  # fixed exe paths, arg lists, no shell (semgrep false positive)
            subprocess.Popen(
                [str(EDGE), f"--app={url}", "--window-size=1280,820"],  # nosemgrep
                creationflags=NOWIN,
            )
        else:
            webbrowser.open(url)

    threading.Thread(target=go, daemon=True, name=thread_name).start()


def open_hud() -> threading.Thread | None:
    """Open the HUD in its own app window (no tabs, no address bar) once the web server
    is up, or bring the one already open to the front."""
    if _focus_hud():
        return None
    # shortcut: Linux can't raise the open HUD (Wayland forbids it), so it just stays put.
    if _HUD_PROC and _HUD_PROC[0].poll() is None:
        return None
    guard = _acquire_hud_launch_guard()
    if guard is None:
        return None

    def go():
        try:
            # Wait for Ultron's own HUD. Another app (e.g. a different vite site) may hold
            # the default port, so check the page itself, not just that the port is open.
            url = HUD
            for _ in range(120):
                env = os.environ.get("ULTRON_HUD_PORT", "")
                ports = [int(env)] if env.isdigit() else range(5173, 5183)
                port = next((p for p in ports if _is_hud(p)), None)
                if port:
                    url = f"http://localhost:{port}/ultron?app=1"  # app=1: the page can float
                    break
                time.sleep(1)
            if _focus_hud():
                return
            if EDGE:  # fixed exe paths, arg lists, no shell (semgrep false positive)
                args = [str(EDGE), f"--app={url}", "--window-size=1280,820"]
                if not IS_WIN:  # own profile = own process, so we can tell it is open
                    args.append(f"--user-data-dir={HOME_DIR / 'hud-browser'}")
                _HUD_PROC[:] = [
                    subprocess.Popen(args, creationflags=NOWIN)  # nosemgrep
                ]
            else:
                webbrowser.open(url)
            # Keep the guard briefly until Edge creates its window so rapid clicks don't duplicate it.
            for _ in range(20):
                if _hud_window():
                    break
                time.sleep(0.25)
        finally:
            _release_hud_launch_guard(guard)

    try:
        worker = threading.Thread(target=go, daemon=True, name="ultron-open-hud")
        worker.start()
    except BaseException:
        _release_hud_launch_guard(guard)
        raise
    return worker


def open_daypilot() -> None:
    """Open DayPilot in its own standalone app window (no tabs, no address bar)."""
    _launch_app_window("/daypilot?app=1", "ultron-open-daypilot")


def _hue_angle(rgb: tuple[int, int, int]) -> float:
    import math

    r, g, b = (c / 255.0 for c in rgb)
    i = 0.596 * r - 0.274 * g - 0.322 * b
    q = 0.211 * r - 0.523 * g + 0.312 * b
    return math.atan2(q, i)


def _tint_rgba(rgba: np.ndarray, target_rgb: tuple[int, int, int]) -> np.ndarray:
    """Shift base Ultron-red RGBA pixels toward *target_rgb* via YIQ rotation."""
    import math

    base_rgb = PERSONAS[DEFAULT_PERSONA_ID].rgb
    if target_rgb == base_rgb:
        return rgba
    ang = _hue_angle(target_rgb) - _hue_angle(base_rgb)
    ca, sa = math.cos(ang), math.sin(ang)
    # Combined RGB -> YIQ -> rotate(I, Q) -> RGB 3x3 matrix
    to_yiq = np.array(
        [[0.299, 0.587, 0.114], [0.596, -0.274, -0.322], [0.211, -0.523, 0.312]],
        dtype=np.float32,
    )
    rot_iq = np.array(
        [[1.0, 0.0, 0.0], [0.0, ca, -sa], [0.0, sa, ca]],
        dtype=np.float32,
    )
    to_rgb = np.array(
        [[1.0, 0.956, 0.621], [1.0, -0.272, -0.647], [1.0, -1.106, 1.703]],
        dtype=np.float32,
    )
    m = to_rgb @ rot_iq @ to_yiq
    rgb = rgba[..., :3].astype(np.float32) / 255.0
    shifted = np.clip(rgb @ m.T, 0.0, 1.0) * 255.0
    out = rgba.copy()
    out[..., :3] = shifted.astype(np.uint8)
    return out


_HUD_RECT: list[int] = []  # where the HUD window was before it floated


def float_hud(on: bool) -> None:
    """Vision mode while Ultron works on the PC: shrink the HUD window to a small camera
    that stays on top of every app (drag it by its title bar), then put it back."""
    if not IS_WIN:  # shortcut: Wayland can't pin or move another app's window
        return
    from ctypes import wintypes

    user32, hwnd = ctypes.windll.user32, _hud_window()
    if not hwnd or on == bool(_HUD_RECT):
        return
    flags = 0x0010 | 0x0040  # SWP_NOACTIVATE | SWP_SHOWWINDOW: never steal focus
    pos = (
        ctypes.WINFUNCTYPE(  # typed, so HWND_TOPMOST (-1) reaches Windows as a pointer
            wintypes.BOOL,
            wintypes.HWND,
            wintypes.HWND,
            *[ctypes.c_int] * 4,
            wintypes.UINT,
        )(("SetWindowPos", user32))
    )
    if on:
        r = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(r))
        _HUD_RECT[:] = [r.left, r.top, r.right - r.left, r.bottom - r.top]
        user32.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE: un-maximize first
        work = wintypes.RECT()
        user32.SystemParametersInfoW(0x30, 0, ctypes.byref(work), 0)  # SPI_GETWORKAREA
        k = user32.GetDpiForSystem() / 96
        w, h = round(400 * k), round(290 * k)
        x, y = work.right - w - round(16 * k), work.bottom - h - round(16 * k)
        pos(hwnd, -1, x, y, w, h, flags)  # HWND_TOPMOST
    else:
        pos(hwnd, -2, *_HUD_RECT, flags)  # HWND_NOTOPMOST
        _HUD_RECT.clear()


def orb_frames(
    state: str,
    size: int,
    target_rgb: tuple[int, int, int] = (255, 42, 31),
):
    """The floating orb: loops rendered from the HUD's v3 neural orb (scripts/make_widget_orb.py)."""
    from PIL import Image, ImageOps, ImageSequence

    look = {
        "follow": "hearing",
        "starting": "idle",
        "paused": "idle",
        "failed": "error",
    }.get(state, state)
    frames = []
    with Image.open(Path(__file__).with_name("widget_orb") / f"{look}.webp") as im:
        for f in ImageSequence.Iterator(im):
            f = f.convert("RGBA").resize((size, size), Image.LANCZOS)
            if state in (
                "starting",
                "paused",
            ):  # grey while starting up or with the mic off
                f = Image.merge(
                    "RGBA",
                    (*ImageOps.grayscale(f).convert("RGB").split(), f.getchannel("A")),
                )
            elif target_rgb != PERSONAS[DEFAULT_PERSONA_ID].rgb:
                arr = _tint_rgba(np.array(f), target_rgb)
                f = Image.fromarray(arr, mode="RGBA")
            frames.append(f)
    return frames


def widget_label_font(size: int) -> tuple[str, int, str]:
    """Font for the "ULTRON" label under the orb, which is ``size`` pixels wide.

    ``size`` is already scaled to real pixels for the display DPI. Tk reads a
    positive font size as points and scales points by the DPI again, so the
    size is given in pixels instead (a negative size). At 96 DPI the 15 pt
    label is 20 px tall, and it keeps that share of the orb at any scale.
    """
    return ("Segoe UI", -max(13, round(size * 0.16 * 96 / 72)), "bold")


class Widget:
    """Small always-on-top orb: dim when idle, bright while you talk. Click = open HUD, drag = move."""

    KEY = "#010203"  # this colour is see-through on Windows (a dark square on Linux)
    ALPHA = {
        "idle": 0.9,
        "follow": 1.0,
        "hearing": 1.0,
        "thinking": 1.0,
        "speaking": 1.0,
        "paused": 0.55,
        "error": 0.9,
        "starting": 0.6,
        "failed": 0.9,
    }
    ACTIVE = ("hearing", "thinking", "speaking", "follow")
    SIZE = 96

    def __init__(self, app: UltronApp):
        import tkinter as tk

        self.app = app
        self.root = tk.Tk()
        self.root.withdraw()
        dpi = (
            ctypes.windll.user32.GetDpiForSystem()
            if IS_WIN
            else self.root.winfo_fpixels("1i")
        )
        self.SIZE = round(96 * dpi / 96)  # same look at any display scale
        self.WIN_W = round(self.SIZE * 1.65)
        self.ORB_X = (self.WIN_W - self.SIZE) // 2
        self.win = tk.Toplevel(self.root)
        self.win.overrideredirect(True)
        self.win.attributes("-topmost", True, "-alpha", 0.4)
        if IS_WIN:  # Tk has no see-through colour on X11
            self.win.attributes("-transparentcolor", self.KEY)
        self.win.configure(bg=self.KEY)
        self.LABEL_H = round(self.SIZE * 0.3)
        self.canvas = tk.Canvas(
            self.win,
            width=self.WIN_W,
            height=self.SIZE + self.LABEL_H,
            bg=self.KEY,
            highlightthickness=0,
            bd=0,
        )
        self.canvas.pack()
        self.img = self.canvas.create_image(self.ORB_X, 0, anchor="nw")
        p = app.persona
        # Pixel font size prevents Windows DPI double-scaling under the orb.
        font = widget_label_font(self.SIZE)
        ty = self.SIZE + self.LABEL_H // 2
        self.label_shadow_id = self.canvas.create_text(
            self.WIN_W // 2 + 1,
            ty + 1,
            text=p.name.upper(),
            fill="#1a0202",
            font=font,
        )
        self.label_fg_id = self.canvas.create_text(
            self.WIN_W // 2,
            ty,
            text=p.name.upper(),
            fill=p.accent_hex,
            font=font,
        )
        sw, sh = self.root.winfo_screenwidth(), self.root.winfo_screenheight()
        x, y = app.s.get("widget_pos") or (sw - self.WIN_W - 24, sh - self.SIZE - 90)
        # keep it on screen, counting every monitor (the virtual desktop)
        if IS_WIN:
            m = ctypes.windll.user32.GetSystemMetrics
            vx, vy, vw, vh = m(76), m(77), m(78), m(79)
        else:  # the X screen already spans every monitor
            vx, vy, vw, vh = 0, 0, sw, sh
        x, y = (
            min(max(vx, x), vx + vw - self.WIN_W),
            min(max(vy, y), vy + vh - (self.SIZE + self.LABEL_H)),
        )
        self.win.geometry(f"{self.WIN_W}x{self.SIZE + self.LABEL_H}+{x}+{y}")
        self.frames: dict[tuple[str, str], list] = {}
        self.pil: dict[tuple[str, str], list] = {}
        self.tick, self.press, self.shown = 0, None, None
        self._rendered_pids: set[str] = set()
        self._shown_pid: str = p.id
        self._start_render(p)

        self._tk_persona = tk.StringVar(value=p.id)
        self._tk_summon_any = tk.BooleanVar(value=app.summon_any)
        self.menu = tk.Menu(self.win, tearoff=0)
        self.menu.add_command(label="Open HUD", command=open_hud)
        self.menu.add_command(label="Open DayPilot", command=open_daypilot)
        persona_menu = tk.Menu(self.menu, tearoff=0)
        for item in list_personas():
            persona_menu.add_radiobutton(
                label=item.name,
                variable=self._tk_persona,
                value=item.id,
                command=lambda pid=item.id: app.set_persona(
                    pid, sync_server=True, announce=True
                ),
            )
        self.menu.add_cascade(label="Persona", menu=persona_menu)
        self.menu.add_checkbutton(
            label="Listen for all names",
            variable=self._tk_summon_any,
            command=lambda: app.set_summon_any(not app.summon_any),
        )
        self.menu.add_command(label="Hide this widget", command=app.toggle_widget)
        for ev, fn in (
            ("<ButtonPress-1>", self._down),
            ("<B1-Motion>", self._drag),
            ("<ButtonRelease-1>", self._up),
            ("<Button-3>", lambda e: self.menu.tk_popup(e.x_root, e.y_root)),
        ):
            self.canvas.bind(ev, fn)
        if IS_WIN:  # Pilot (and its pill) is Windows-only for now
            self._pill_init(tk, sw)
        self._frame()

    def _start_render(self, p: Persona) -> None:
        if p.id in self._rendered_pids:
            return
        self._rendered_pids.add(p.id)
        pid, rgb = p.id, p.rgb

        def render():
            try:
                for st in (
                    "idle",
                    "starting",
                    "paused",
                    "hearing",
                    "speaking",
                    "thinking",
                    "follow",
                    "error",
                    "failed",
                ):
                    self.pil[(pid, st)] = orb_frames(st, self.SIZE, rgb)
            except Exception:
                log.exception("Orb rendering failed for %s", pid)

        threading.Thread(target=render, daemon=True, name=f"ultron-orb-{pid}").start()

    def _pill_init(self, tk, sw: int) -> None:  # noqa: ANN001
        """Pilot mode's pill (drawn by pilot_pill): top centre, see-through to clicks."""
        from ultron import pilot_pill

        self.pill_k = self.SIZE / 96
        w, h = round(pilot_pill.W * self.pill_k), round(pilot_pill.H * self.pill_k)
        self.pill = tk.Toplevel(self.root)
        self.pill.overrideredirect(True)
        self.pill.attributes("-topmost", True, "-transparentcolor", self.KEY)
        self.pill.configure(bg=self.KEY)
        self.pill_label = tk.Label(self.pill, bg=self.KEY, bd=0, highlightthickness=0)
        self.pill_label.pack()
        self.pill.geometry(f"{w}x{h}+{(sw - w) // 2}+{round(10 * self.pill_k)}")
        self.pill.withdraw()
        self.pill_shown = False
        self.pill_last: tuple = ()
        self.pill.update_idletasks()
        user32 = ctypes.windll.user32
        hwnd = user32.GetParent(self.pill.winfo_id())
        ex = user32.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE: layered, click-through
        user32.SetWindowLongW(hwnd, -20, ex | 0x80000 | 0x20)

    def _pill_frame(self) -> None:
        from PIL import ImageTk

        from ultron import pilot_pill

        status, info = self.app.pilot, self.app.pilot_info
        if bool(status) != self.pill_shown:
            (self.pill.deiconify if status else self.pill.withdraw)()
            self.pill_shown = bool(status)
        if not status:
            return
        working = pilot_pill.mood(status) == "busy" and status != "ready"
        secs = (
            time.time() - info["since"] if working and info["since"] else info["took"]
        )
        frame = (
            status,
            info["step"],
            round(secs, 1),
            self.tick if working else 0,
            self.app.persona.id,
        )
        if frame == self.pill_last:  # idle: nothing moves, nothing to draw
            return
        self.pill_last = frame
        self.pill.attributes("-topmost", True)
        img = pilot_pill.render(
            status,
            info["step"],
            secs,
            self.tick,
            self.pill_k,
            accent=self.app.persona.rgb,
        )
        self.pill_img = ImageTk.PhotoImage(img)  # kept: Tk drops unreferenced images
        self.pill_label.configure(image=self.pill_img)

    def _down(self, e):
        self.press = [e.x_root, e.y_root, self.win.winfo_x(), self.win.winfo_y(), False]

    def _drag(self, e):
        x0, y0, wx, wy, moved = self.press
        dx, dy = e.x_root - x0, e.y_root - y0
        if moved or abs(dx) + abs(dy) > 4:
            self.press[4] = True
            self.win.geometry(f"+{wx + dx}+{wy + dy}")

    def _up(self, _e):
        if self.press and self.press[4]:
            self.app.s["widget_pos"] = [self.win.winfo_x(), self.win.winfo_y()]
            save_settings(self.app.s)
        else:
            open_hud()
        self.press = None

    def _frame(self):
        if self.app.done:
            self.root.destroy()
            return
        p = self.app.persona
        # All Tk updates happen strictly on the main UI thread here.
        if p.id != self._shown_pid:
            self._shown_pid = p.id
            self.canvas.itemconfigure(self.label_shadow_id, text=p.name.upper())
            self.canvas.itemconfigure(
                self.label_fg_id, text=p.name.upper(), fill=p.accent_hex
            )
            self._tk_persona.set(p.id)
        if self._tk_summon_any.get() != self.app.summon_any:
            self._tk_summon_any.set(self.app.summon_any)
        self._start_render(p)
        if IS_WIN:
            self._pill_frame()
        state = self.app.state or "starting"
        visible = self.app.s.get("widget", True)
        if visible != self.shown:
            (self.win.deiconify if visible else self.win.withdraw)()
            self.shown = visible
        if visible:
            self.win.attributes("-topmost", True, "-alpha", self.ALPHA[state])
            from PIL import ImageTk

            for st in (
                state,
                "idle",
            ):  # the idle look stands in until this state's frames are drawn
                key = (p.id, st)
                if key not in self.frames and key in self.pil:
                    self.frames[key] = [ImageTk.PhotoImage(f) for f in self.pil[key]]
            frames = (
                self.frames.get((p.id, state))
                or self.frames.get((p.id, "idle"))
                or self.frames.get((DEFAULT_PERSONA_ID, state))
                or self.frames.get((DEFAULT_PERSONA_ID, "idle"))
            )
            if frames:
                self.tick += 1
                i = (
                    self.tick if state in self.ACTIVE else self.tick // 2
                )  # calm states turn slowly
                self.canvas.itemconfigure(self.img, image=frames[i % len(frames)])
            speaking = state == "speaking" or bool(
                getattr(getattr(self.app, "mouth", None), "speaking", False)
            )
            self._speaking_ring(speaking, p.accent_hex)
        else:
            self._speaking_ring(False, p.accent_hex)
        self.root.after(70, self._frame)

    def _speaking_ring(self, speaking: bool, accent: str) -> None:
        """Draw pulsing concentric voice rings behind the orb while speaking."""
        prev = getattr(self, "_speak_ring_ids", [])
        for cid in prev:
            self.canvas.delete(cid)
        self._speak_ring_ids = []
        if not speaking:
            return
        cx, cy = self.WIN_W / 2, self.SIZE / 2
        min_r = self.SIZE * 0.34
        max_r = min(self.WIN_W, self.SIZE) / 2 - 2
        span = max(2.0, max_r - min_r)
        for offset in (0.0, 0.5):
            ph = ((self.tick % 14) / 14.0 + offset) % 1.0
            r = min_r + span * ph
            cid = self.canvas.create_oval(
                cx - r,
                cy - r,
                cx + r,
                cy + r,
                outline=accent,
                width=2 if ph < 0.55 else 1,
            )
            self.canvas.tag_lower(cid, self.img)
            self._speak_ring_ids.append(cid)

    def run(self):
        self.root.mainloop()


# -- tray app -----------------------------------------------------------------------------------


class UltronApp:
    # Default Ultron tray colors & tooltips (class-level for backwards compatibility and
    # tests that inspect UltronApp.COLORS / UltronApp.TIPS without instantiating __init__).
    COLORS = {
        "idle": (255, 42, 31),
        "follow": (255, 42, 31),
        "hearing": (255, 42, 31),
        "thinking": (254, 103, 31),
        "speaking": (255, 42, 31),
        "paused": (110, 110, 110),
        "error": (180, 0, 200),
        "starting": (110, 110, 110),
        "failed": (180, 0, 200),
    }
    TIPS = {
        "idle": 'Ultron: say "Ultron"',
        "follow": "Ultron: listening for your follow-up",
        "hearing": "Ultron: hearing you",
        "thinking": "Ultron: thinking",
        "speaking": "Ultron: speaking",
        "paused": "Ultron: microphone off",
        "error": "Ultron: microphone problem (see desktop.log)",
        "starting": "Ultron: starting up",
        "failed": "Ultron: couldn't start (see desktop.log)",
    }

    # One line per brain mode from /v1/ultron/brain, for the tray tooltip and menu. What
    # "local" proves is who answers, not that nothing at all leaves: a vision question
    # still posts its frame to a cloud key when one is set, so the words claim only this.
    MODES = {
        "local": "local (this PC answers)",
        "hybrid": "hybrid (cloud, then local)",
        "cloud": "cloud",
        "none": "no brain (see desktop.log)",
    }

    def __init__(self):
        self.started = time.time()
        self.s = load_settings()
        self.persona: Persona = get_active_persona()
        self.summon_any: bool = get_summon_any()
        self.mouth = Mouth(self.s, persona_fn=lambda: self.persona)
        self.brain = Brain(self.mouth, app=self)
        self.ears = Ears(self)
        self.hud_listening = False
        self.pilot = ""  # Pilot mode's status while it is on ("" = off)
        self.pilot_info = {"step": 0, "since": 0.0, "took": 0.0}
        self.conversing = False
        self.state = ""
        self.mode = ""  # "local" / "hybrid" / "cloud" / "none", from the server
        self.mode_checked = 0.0
        self.icon = None
        self.done = False

    def _state_color(self, state: str) -> tuple[int, int, int]:
        p = getattr(self, "persona", None)
        if p is None:
            return self.COLORS.get(state, (255, 42, 31))
        r, g, b = p.rgb
        if state in ("paused", "starting"):
            return (110, 110, 110)
        if state in ("error", "failed"):
            return (180, 0, 200)
        if state == "thinking":
            return (min(255, int(r * 0.8 + 50)), min(255, int(g * 0.8 + 70)), b)
        return (r, g, b)

    def _tip(self, state: str) -> str:
        p = getattr(self, "persona", None)
        if p is None:
            return self.TIPS.get(state, "Ultron")
        tips = {
            "idle": f'{p.name}: say "{p.wake_words[0]}"',
            "follow": f"{p.name}: listening for your follow-up",
            "hearing": f"{p.name}: hearing you",
            "thinking": f"{p.name}: thinking",
            "speaking": f"{p.name}: speaking",
            "paused": f"{p.name}: microphone off",
            "error": f"{p.name}: microphone problem (see desktop.log)",
            "starting": f"{p.name}: starting up",
            "failed": f"{p.name}: couldn't start (see desktop.log)",
        }
        return tips.get(state, p.name)

    def _image(self, rgb):
        from PIL import Image, ImageDraw

        img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.ellipse((4, 4, 60, 60), outline=rgb + (255,), width=6)
        d.ellipse((22, 22, 42, 42), fill=rgb + (255,))
        return img

    def set_state(self, state: str, *, force: bool = False) -> None:
        if (state == self.state and not force) or self.icon is None:
            return
        self.state = state
        report_state(state)
        self.icon.icon = self._image(self._state_color(state))
        self._retitle()

    def _retitle(self) -> None:
        """The tooltip says both what it is doing and where the answers come from: the
        second half is what tells a user with a dead key that the PC is answering."""
        if self.icon is None:
            return
        tip = self._tip(self.state or "starting")
        word = self.MODES.get(self.mode)
        self.icon.title = f"{tip} · {word}" if word else tip

    def _read_mode(self) -> None:
        try:
            d = httpx.get(f"{API}/v1/ultron/brain", timeout=5).json()
        except Exception:
            return
        mode = d.get("mode") if isinstance(d, dict) else None
        if mode in self.MODES and mode != self.mode:
            self.mode = mode
            self._retitle()

    def set_persona(
        self,
        persona_id: str,
        *,
        sync_server: bool = True,
        announce: bool = False,
    ) -> None:
        new_p = get_persona(persona_id)
        changed = new_p.id != self.persona.id
        if changed:
            self.persona = new_p
            set_active_persona_id(new_p.id)
            self.brain.reset_history()
            self.set_state(self.state or "idle", force=True)
        if sync_server:

            def push():
                try:
                    httpx.post(
                        f"{API}/v1/ultron/persona",
                        json={"id": new_p.id},
                        timeout=2,
                    )
                except Exception:
                    pass

            threading.Thread(target=push, daemon=True).start()
        if announce:
            self.mouth.stop()
            play_persona_chime(new_p.chime)
            self.mouth.say(new_p.greeting)

    def set_summon_any(self, enabled: bool) -> None:
        self.summon_any = set_summon_any(enabled)

        def push():
            try:
                httpx.post(
                    f"{API}/v1/ultron/persona",
                    json={"summon_any": self.summon_any},
                    timeout=2,
                )
            except Exception:
                pass

        threading.Thread(target=push, daemon=True).start()

    def _events(self) -> None:
        """Speak reminders / morning brief, sync persona, and pause while the HUD listens."""
        vision = False
        # one client: httpx.get sets up TLS each time, which cost 12% of a core while idle
        client = httpx.Client()
        while True:
            try:
                d = client.get(
                    f"{API}/v1/ultron/events", params={"client": "desktop"}, timeout=5
                ).json()
                self.hud_listening = bool(d.get("hud_listening"))
                srv_pid = d.get("persona")
                if isinstance(srv_pid, str) and srv_pid != self.persona.id:
                    self.set_persona(srv_pid, sync_server=False, announce=False)
                if "summon_any" in d:
                    self.summon_any = bool(d["summon_any"])
                vision = bool(d.get("vision_on"))
                float_hud(vision and bool(d.get("vision_mini")))
                self.pilot = (
                    (d.get("pilot_status") or "ready") if d.get("pilot_on") else ""
                )
                self.pilot_info = {
                    k: d.get(f"pilot_{k}") or 0 for k in ("step", "since", "took")
                }
                if d.get("restart_at", 0) > self.started:  # "Ultron, restart yourself"
                    self._restart()
                if self.mode_checked < time.time() - 30:
                    self.mode_checked = time.time()
                    self._read_mode()
                for ev in d.get("events", []):
                    if (
                        time.time() - ev.get("ts", 0) < 600
                    ):  # don't read out stale reminders
                        self.mouth.say(_persona(ev["text"], self.persona))
                        if self.icon is not None:
                            self.icon.notify(ev["text"][:250], self.persona.name)
            except Exception:
                pass
            # the float and Pilot's pill follow quickly
            time.sleep(1 if vision or self.pilot else 2)

    def _restart(self) -> None:
        """Finish speaking, stop the services this app started, and exit: the watchdog
        starts a fresh copy, which starts the server again on the current code.
        ponytail: a server this app didn't start keeps running its old code."""
        end = time.time() + 15
        while self.mouth.speaking and time.time() < end:
            time.sleep(0.2)
        log.info("Restarting on request")
        stop_services()
        stop_server()
        os._exit(3)  # nonzero: the watchdog restarts us

    def _set_pilot(self, on: bool) -> None:
        try:
            r = httpx.post(f"{API}/v1/ultron/pilot", params={"on": on}, timeout=5)
            self.pilot = ("ready" if r.json().get("on") else "") if r.is_success else ""
            self.mouth.say(r.json().get("say", ""))
        except Exception:
            log.warning("Couldn't switch Pilot mode", exc_info=True)

    def _toggle(self, key: str):
        def fn(_icon, _item):
            self.s[key] = not self.s[key]
            save_settings(self.s)
            if key == "listening" and not self.s[key]:
                self.mouth.stop()

        return fn

    def _set_mic(self, name: str):
        def fn(_icon, _item):
            self.s["mic"] = name
            save_settings(self.s)
            self.ears.restart.set()

        return fn

    def _select_persona(self, pid: str):
        def fn(_icon, _item):
            self.set_persona(pid, sync_server=True, announce=True)

        return fn

    def menu(self):
        import pystray
        from pystray import MenuItem as Item

        mics = [
            Item(
                n,
                self._set_mic(n),
                checked=lambda _i, n=n: self.s["mic"] == n,
                radio=True,
            )
            for n in list_mics()
        ]
        personas = [
            Item(
                p.name,
                self._select_persona(p.id),
                checked=lambda _i, pid=p.id: self.persona.id == pid,
                radio=True,
            )
            for p in list_personas()
        ]
        return pystray.Menu(
            Item("Open HUD", lambda *_: open_hud(), default=True),
            Item("Open DayPilot", lambda *_: open_daypilot()),
            Item("Persona", pystray.Menu(*personas)),
            Item(
                "Listen for all character names",
                lambda *_: self.set_summon_any(not self.summon_any),
                checked=lambda _i: self.summon_any,
            ),
            Item(
                "Floating widget",
                lambda *_: self.toggle_widget(),
                checked=lambda _i: self.s.get("widget", True),
            ),
            Item(
                "Listening (Wake word)",
                self._toggle("listening"),
                checked=lambda _i: self.s["listening"],
            ),
            Item(
                "Private voice (offline)",
                self._toggle("private_voice"),
                checked=lambda _i: self.s["private_voice"],
            ),
            Item(
                lambda _i: f"Brain: {self.MODES.get(self.mode, 'checking…')}",
                lambda *_: None,
                enabled=False,
            ),
            Item("Microphone", pystray.Menu(*mics)),
            Item(
                "Start with Windows" if IS_WIN else "Start at login",
                lambda *_: set_autostart(not autostart_on()),
                checked=lambda _i: autostart_on(),
            ),
            Item(
                "Start Ollama with Ultron",
                lambda *_: self._toggle_ollama(),
                checked=lambda _i: bool(self.s.get("ollama_autostart", False)),
            ),
            Item(
                "Pilot mode (I drive the PC)",
                lambda *_: self._set_pilot(not self.pilot),
                checked=lambda _i: bool(self.pilot),
            ),
            pystray.Menu.SEPARATOR,
            Item("Quit Ultron", self.quit),
        )

    def _toggle_ollama(self) -> None:
        """Keep the local model's server running while Ultron runs.

        Switching it on starts Ollama at once: a switch that says yes and then does
        nothing until the next restart is a worse answer than no switch at all."""
        self.s["ollama_autostart"] = not self.s.get("ollama_autostart", False)
        save_settings(self.s)
        if not self.s["ollama_autostart"]:
            return
        url = first_run.ollama_url()
        if _ollama_answers(url):
            self.notify(f"Ollama is already running at {url}.")
            return
        with open(HOME_DIR / "desktop-services.log", "ab") as out:
            problem = ensure_ollama(url, True, out)
        self.notify(problem or f"Starting Ollama at {url}.")

    def toggle_widget(self) -> None:
        self.s["widget"] = not self.s.get("widget", True)
        save_settings(self.s)

    def quit(self, icon, _item) -> None:
        self.mouth.stop()
        stop_services()
        self.done = True
        icon.stop()

    def notify(self, text: str) -> None:
        """A Windows notification from the tray icon (best effort)."""
        if self.icon is None:
            return
        p = getattr(self, "persona", None)
        try:
            self.icon.notify(text, p.name if p is not None else "Ultron")
        except Exception:
            log.debug("Notification failed", exc_info=True)

    def _daypilot_poll(self) -> None:
        """Poll DayPilot quiet-hours reminders and focus timer completion."""
        last_rem_check = 0.0
        notified_focus_ids: set[str] = set()
        while not self.done:
            now = time.time()
            try:
                if now - last_rem_check >= 60:
                    last_rem_check = now
                    r = httpx.get(f"{API}/v1/daypilot/reminders/due", timeout=5)
                    if r.is_success:
                        data = r.json()
                        for rem in data.get("reminders", []):
                            if self.icon is not None:
                                self.icon.notify(
                                    str(rem.get("body", ""))[:250],
                                    str(rem.get("title", "DayPilot"))[:64],
                                )
                            play_persona_chime(self.persona.chime)
                            try:
                                httpx.post(
                                    f"{API}/v1/daypilot/reminders/{rem['id']}/ack",
                                    timeout=5,
                                )
                            except Exception:
                                pass
                    br = httpx.get(f"{API}/v1/daypilot/briefing/due", timeout=5)
                    if br.is_success:
                        brief = br.json().get("briefing")
                        if brief and brief.get("spoken_text"):
                            spoken = str(brief["spoken_text"])
                            if self.s.get("listening") and not self.mouth.speaking:
                                self.mouth.say(spoken)
                            elif self.icon is not None:
                                self.icon.notify(spoken[:250], self.persona.name)
                            try:
                                httpx.post(
                                    f"{API}/v1/daypilot/briefing/{brief['id']}/ack",
                                    json={"status": "spoken"},
                                    timeout=5,
                                )
                            except Exception:
                                pass
                fr = httpx.get(f"{API}/v1/daypilot/focus", timeout=5)
                if fr.is_success:
                    foc = fr.json().get("focus")
                    if (
                        foc
                        and foc.get("status") == "running"
                        and int(foc.get("remaining_sec", 1)) == 0
                        and foc["id"] not in notified_focus_ids
                    ):
                        notified_focus_ids.add(foc["id"])
                        if self.icon is not None:
                            self.icon.notify(
                                f"Focus sprint complete: {foc.get('label', 'Focus')}",
                                "DayPilot Focus",
                            )
                        play_persona_chime(self.persona.chime)
            except Exception:
                pass
            time.sleep(15)

    def _boot(self) -> None:
        self.set_state("starting")
        try:
            problems = ensure_services()
        except Exception:
            log.exception("Ultron couldn't start its services")
            problems = ["Ultron couldn't start its services"]
        if not _port_open(int(API.rsplit(":", 1)[1])):
            # No brain to talk to: listening would only fail. Stay in the tray so the
            # user sees the problem and can Quit; the details are in desktop.log.
            log.error("Ultron isn't running: %s", "; ".join(problems) or "no server")
            self.set_state("failed")
            self.notify(
                (problems[0] if problems else "The Ultron server isn't running")
                + ". Details are in desktop.log."
            )
            return
        if problems:
            self.notify(". ".join(problems) + ".")
        # Online as soon as the brain answers; the voice models keep loading in the background.
        self.set_state("idle")
        threading.Thread(target=self._events, daemon=True, name="ultron-events").start()
        if hasattr(self, "_daypilot_poll"):
            threading.Thread(
                target=self._daypilot_poll, daemon=True, name="ultron-daypilot"
            ).start()
        threading.Thread(target=self.ears.run, daemon=True, name="ultron-ears").start()
        p = getattr(self, "persona", None) or PERSONAS[DEFAULT_PERSONA_ID]
        play_persona_chime(p.chime)
        self.mouth.say(p.greeting)

    def run(self) -> None:
        import pystray

        # Linux: open Tk before the tray starts. Tk holds the GIL while it connects to X,
        # and pystray grabs the whole X server for a moment: together they deadlock.
        widget = None if IS_WIN else Widget(self)
        self.icon = pystray.Icon(
            "ultron",
            self._image(self._state_color("starting")),
            self._tip("starting"),
            self.menu(),
        )
        threading.Thread(target=self._boot, daemon=True, name="ultron-boot").start()
        self.icon.run_detached()  # tray runs in the background; the widget needs the main thread
        (widget or Widget(self)).run()
        if self.done:
            # Daemon threads still hold native PortAudio/ctranslate2/COM state; Py_FinalizeEx
            # crashes with 0xc0000374 on Windows, causing watchdog() to restart after Quit.
            logging.shutdown()
            os._exit(0)


from ultron.desktop.chime import (  # noqa: E402
    play_persona_chime,
    synth_persona_chime_wav,  # noqa: F401
)


def watchdog() -> None:
    """Run the app in a child process and start it again if it crashes.

    The audio and tray libraries are native code; a crash there (Windows heap corruption)
    can't be caught in Python. Quit from the tray exits with 0 and ends this too.
    """
    args = [a for a in sys.argv[1:] if a != "--child"]
    crashes: list[float] = []
    while True:
        rc = subprocess.call(
            [sys.executable, "-m", "ultron.ultron_desktop", "--child", *args]
        )
        if rc == 0:
            return
        now = time.time()
        crashes = [t for t in crashes if now - t < 300] + [now]
        log.error("Ultron desktop exited with code %#x; restarting", rc & 0xFFFFFFFF)
        if len(crashes) > 5:  # crashing over and over: stop instead of looping forever
            log.error("Ultron desktop keeps crashing; giving up")
            return
        time.sleep(3)


_LOCK: list = []  # Linux: the open lock file, held while the app runs


def already_running() -> bool:
    """True when another copy of the desktop app holds the lock."""
    if IS_WIN:
        ctypes.windll.kernel32.CreateMutexW(None, False, "Local\\UltronDesktop")
        return ctypes.windll.kernel32.GetLastError() == 183  # ERROR_ALREADY_EXISTS
    import fcntl

    f = open(HOME_DIR / "desktop.lock", "w")  # noqa: SIM115 -- held until exit
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return True
    _LOCK.append(f)
    return False


def main() -> None:
    HOME_DIR.mkdir(exist_ok=True)
    logging.basicConfig(
        filename=HOME_DIR / "desktop.log",
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)  # no line per 4-second poll
    if "--child" not in sys.argv:
        watchdog()
        return
    # One copy only (a second one would answer every question twice).
    if already_running():
        if "--open" in sys.argv:  # already running: the shortcut just opens the window
            load_env()
            worker = open_hud()
            if worker is not None:
                # Keep the shortcut process alive while its daemon opens the HUD.
                worker.join(timeout=15)
        return
    try:  # draw the orb at real pixels (sharp) instead of letting Windows stretch it
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass
    load_env()
    open_hud()  # always show the window with the orb, also after a restart
    try:
        UltronApp().run()
    except Exception:
        log.exception("Ultron desktop crashed")
        raise


if __name__ == "__main__":
    if "--check" in sys.argv:  # quick self-check, no mic or tray
        assert (
            _WAKE_PREFIX.sub("", "Hey Ultron, what's the time?").strip()
            == "what's the time?"
        )
        assert (
            _WAKE_PREFIX.match(" He Ultron")
            and _WAKE_PREFIX.match("Altron.")
            and not _WAKE_PREFIX.match("Ultraviolet light")
        )
        assert _HALLUCINATION.match("Thank you.") and not _HALLUCINATION.match(
            "thank you for the help"
        )
        assert _STOP.match("stop") and not _STOP.match("stop the music")
        print("mic:", pick_mic(""), list_mics())
        print("desktop checks ok")
    else:
        main()
