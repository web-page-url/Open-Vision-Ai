"""Local Ollama LLM discovery, VRAM management, and atomic persistence.

Used by ``ultron_brain.py`` (HTTP routes + voice shortcuts) and synced with
DayPilot's local LLM planner so switching the active local model takes effect
immediately with zero server restart and persists across reboots.
"""

from __future__ import annotations

import logging
import os
import re
import tempfile
from pathlib import Path
from typing import Any

import httpx

from ultron.first_run import ollama_host

logger = logging.getLogger(__name__)

MODEL_NAME_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")
_EMBED_TOKENS = (
    "embed",
    "bge-",
    "bge:",
    "e5-",
    "minilm",
    "nomic-embed",
    "mxbai-embed",
    "snowflake-arctic-embed",
    "jina-embeddings",
    "paraphrase-multilingual",
)
_PARAM_RE = re.compile(r"(\d+(?:\.\d+)?)\s*([bBmM])\b")
DEFAULT_ENV_PATH = Path.home() / ".openjarvis" / "cloud-keys.env"


def is_valid_model_name(name: str) -> bool:
    """Return True if *name* is a safe Ollama model identifier."""
    if not isinstance(name, str):
        return False
    cleaned = name.strip()
    if not cleaned or ".." in cleaned or cleaned.startswith(("/", "-")):
        return False
    return bool(MODEL_NAME_RE.match(cleaned))


def is_embedding_model(name: str, family: str = "") -> bool:
    """Return True if the model is an embedding-only model (not suitable for chat)."""
    hay = f"{name} {family}".lower()
    return any(tok in hay for tok in _EMBED_TOKENS)


def _parse_param_billions(param_size: str, name: str) -> float:
    """Extract approximate parameter count in billions for natural size sorting."""
    for source in (param_size or "", name or ""):
        match = _PARAM_RE.search(source)
        if match:
            val = float(match.group(1))
            unit = match.group(2).lower()
            return val / 1000.0 if unit == "m" else val
    return 9999.0


def _format_param_size(raw: str, name: str) -> str:
    """Return a clean badge like '2B', '3.2B', or '' if unknown."""
    if raw and raw.strip():
        return raw.strip().upper()
    match = _PARAM_RE.search(name or "")
    if match:
        return f"{match.group(1)}{match.group(2).upper()}"
    return ""


def list_ollama_models(
    host: str | None = None,
    *,
    active_model: str = "",
) -> dict[str, Any]:
    """Discover installed Ollama chat models and VRAM via /api/tags & /api/ps."""
    base = (host or ollama_host()).rstrip("/")
    try:
        resp = httpx.get(f"{base}/api/tags", timeout=2.0)
        resp.raise_for_status()
        tags_data = resp.json()
    except Exception as exc:
        logger.debug("Ollama /api/tags unavailable at %s: %s", base, exc)
        return {
            "ollama_running": False,
            "ollama_url": base,
            "models": [],
            "embedding_models": [],
        }

    # Best-effort live VRAM check via /api/ps
    loaded_vram: dict[str, int] = {}
    try:
        ps_resp = httpx.get(f"{base}/api/ps", timeout=1.5)
        if ps_resp.is_success:
            for item in ps_resp.json().get("models") or []:
                mname = str(item.get("name") or item.get("model") or "").strip()
                if not mname:
                    continue
                vram_bytes = int(item.get("size_vram") or item.get("size") or 0)
                loaded_vram[mname] = max(0, round(vram_bytes / (1024 * 1024)))
    except Exception as exc:
        logger.debug("Ollama /api/ps unavailable at %s: %s", base, exc)

    chat_models: list[dict[str, Any]] = []
    embedding_models: list[str] = []
    seen: set[str] = set()

    for raw in tags_data.get("models") or []:
        name = str(raw.get("name") or raw.get("model") or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        details = raw.get("details") or {}
        family = str(details.get("family") or "").strip()
        if is_embedding_model(name, family):
            embedding_models.append(name)
            continue

        size_bytes = int(raw.get("size") or 0)
        param_raw = str(details.get("parameter_size") or "").strip()
        quant = str(details.get("quantization_level") or "").strip()
        vram_mb = loaded_vram.get(name, 0)
        loaded = name in loaded_vram

        chat_models.append(
            {
                "name": name,
                "parameter_size": _format_param_size(param_raw, name),
                "quantization": quant,
                "family": family,
                "size_gb": round(size_bytes / 1e9, 2) if size_bytes > 0 else 0.0,
                "loaded": loaded,
                "vram_mb": vram_mb,
                "_sort_b": _parse_param_billions(param_raw, name),
            }
        )

    active_norm = active_model.strip().lower()
    chat_models.sort(
        key=lambda m: (
            0 if m["loaded"] else 1,
            0 if m["name"].lower() == active_norm else 1,
            m["_sort_b"],
            m["size_gb"],
            m["name"].lower(),
        )
    )
    for m in chat_models:
        m.pop("_sort_b", None)

    return {
        "ollama_running": True,
        "ollama_url": base,
        "models": chat_models,
        "embedding_models": sorted(embedding_models),
    }


def unload_ollama_model(host: str | None, model: str) -> bool:
    """Ask Ollama to evict *model* from GPU VRAM immediately (keep_alive=0)."""
    if not is_valid_model_name(model):
        return False
    base = (host or ollama_host()).rstrip("/")
    try:
        resp = httpx.post(
            f"{base}/api/generate",
            json={
                "model": model.strip(),
                "prompt": "",
                "keep_alive": 0,
                "stream": False,
            },
            timeout=3.0,
        )
        return resp.is_success
    except Exception as exc:
        logger.debug("Could not unload Ollama model %s: %s", model, exc)
        return False


def persist_local_model_env(
    model: str | None = None,
    *,
    local_only: bool | None = None,
    env_path: Path | None = None,
) -> bool:
    """Atomically update local-model env keys in ~/.openjarvis/cloud-keys.env.

    Preserves all existing comments, blank lines, API keys, and ULTRON_VISION_MODEL.
    """
    updates: dict[str, str] = {}
    if model is not None:
        if not is_valid_model_name(model):
            return False
        cleaned = model.strip()
        updates["OMNIROUTE_LOCAL_FALLBACK"] = cleaned
        updates["ULTRON_LOCAL_MODEL"] = cleaned
    if local_only is not None:
        updates["ULTRON_LOCAL_ONLY"] = "1" if local_only else "0"
    if not updates:
        return True

    target = env_path or DEFAULT_ENV_PATH
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        existing_lines: list[str] = []
        if target.exists():
            existing_lines = target.read_text(encoding="utf-8").splitlines()

        remaining = dict(updates)
        out_lines: list[str] = []
        for line in existing_lines:
            stripped = line.strip()
            if stripped and not stripped.startswith("#") and "=" in stripped:
                key = stripped.split("=", 1)[0].strip()
                if key in remaining:
                    out_lines.append(f"{key}={remaining.pop(key)}")
                    continue
            out_lines.append(line)

        for key, val in remaining.items():
            out_lines.append(f"{key}={val}")

        content = "\n".join(out_lines) + "\n"
        fd, tmp_name = tempfile.mkstemp(
            prefix=".cloud-keys-",
            suffix=".tmp",
            dir=str(target.parent),
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(content)
            os.replace(tmp_name, target)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return True
    except OSError as exc:
        logger.warning("Failed to persist local model to %s: %s", target, exc)
        return False


def _norm_tokens(text: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9.]+", text.lower()) if t]


def match_installed_model(
    query: str,
    models: list[dict[str, Any]],
) -> str | None:
    """Fuzzy-match a spoken or typed model query against installed chat models."""
    raw = (query or "").strip()
    if not raw or not models:
        return None
    low = raw.lower()
    names = [str(m.get("name") or "").strip() for m in models if m.get("name")]
    if not names:
        return None

    # 1. Exact (case-insensitive)
    for name in names:
        if name.lower() == low:
            return name

    # 2. Substring match on compact form (e.g. "llama 3.2" -> "llama3.2:3b")
    compact_q = re.sub(r"[^a-z0-9.]", "", low)
    if compact_q:
        for name in names:
            compact_n = re.sub(r"[^a-z0-9.]", "", name.lower())
            if compact_q == compact_n or compact_q in compact_n:
                return name

    # 3. All query tokens appear in model name or parameter_size
    q_tokens = _norm_tokens(low)
    if not q_tokens:
        return None
    best: tuple[int, str] | None = None
    for m in models:
        name = str(m.get("name") or "").strip()
        hay = f"{name} {m.get('parameter_size', '')}".lower()
        hay_compact = re.sub(r"[^a-z0-9.]", "", hay)
        if all(tok in hay or tok in hay_compact for tok in q_tokens):
            score = len(name)
            if best is None or score < best[0]:
                best = (score, name)
    return best[1] if best else None
