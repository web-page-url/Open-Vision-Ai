"""Automations & Routines Engine (Plan 14 §1.3).

Allowlisted multi-step macro engine with Pydantic validation, dry-run preview,
partial-failure handling (``continue`` | ``abort``), rollback snapshots, and
built-in starter routines (Focus Mode, Morning Mode, Shutdown Mode).
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from ultron.core.paths import get_config_dir
from ultron.server.ultron_guard import check_ultron_request

ALLOWED_STEP_TYPES = frozenset(
    {
        "theme.set",
        "persona.set",
        "daypilot.focus.start",
        "daypilot.focus.pause",
        "daypilot.block.start",
        "daypilot.quiet_hours.toggle",
        "daypilot.backup",
        "daypilot.briefing",
        "ultron.vram.free",
        "pc.open_app",
        "pc.media",
        "pc.brightness",
        "pc.close_app",
        "pc.power",
    }
)
DESTRUCTIVE_STEP_TYPES = frozenset({"pc.close_app", "pc.power"})


class RoutineStep(BaseModel):
    type: str
    args: dict[str, Any] = Field(default_factory=dict)

    @field_validator("type")
    @classmethod
    def _validate_step_type(cls, v: str) -> str:
        if v not in ALLOWED_STEP_TYPES:
            raise ValueError(f"Disallowed routine step type: {v!r}")
        return v


class RoutineSpec(BaseModel):
    id: str = Field(..., pattern=r"^[a-z0-9_-]{2,48}$")
    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field(default="", max_length=240)
    triggers: list[str] = Field(default_factory=list)
    on_error: Literal["continue", "abort"] = "continue"
    confirm_required: bool = False
    steps: list[RoutineStep] = Field(..., min_length=1, max_length=20)
    builtin: bool = False

    def requires_confirmation(self) -> bool:
        return self.confirm_required or any(
            s.type in DESTRUCTIVE_STEP_TYPES for s in self.steps
        )


BUILTIN_ROUTINES: list[RoutineSpec] = [
    RoutineSpec(
        id="focus-mode",
        name="Focus Mode",
        description=(
            "Switch to Obsidian theme, start a 45-min focus sprint, "
            "and activate J.A.R.V.I.S."
        ),
        triggers=["focus mode", "deep work mode", "start focus mode"],
        on_error="continue",
        builtin=True,
        steps=[
            RoutineStep(type="theme.set", args={"preset": "obsidian"}),
            RoutineStep(
                type="daypilot.focus.start",
                args={"duration_min": 45, "label": "Deep Work"},
            ),
            RoutineStep(type="persona.set", args={"id": "jarvis"}),
        ],
    ),
    RoutineSpec(
        id="gym-mode",
        name="Gym Mode",
        description="Pause focus timer and log a 60m Gym life block starting now.",
        triggers=[
            "gym mode",
            "i'm heading to the gym",
            "heading to the gym",
            "going to the gym",
        ],
        on_error="continue",
        builtin=True,
        steps=[
            RoutineStep(type="daypilot.focus.pause", args={}),
            RoutineStep(
                type="daypilot.block.start",
                args={"title": "Gym", "duration_min": 60, "category": "life"},
            ),
        ],
    ),
    RoutineSpec(
        id="morning-mode",
        name="Morning Mode",
        description="Run DayPilot morning briefing and check today's readiness.",
        triggers=["morning mode", "start my morning", "good morning routine"],
        on_error="continue",
        builtin=True,
        steps=[
            RoutineStep(type="daypilot.briefing", args={}),
        ],
    ),
    RoutineSpec(
        id="shutdown-mode",
        name="Shutdown Mode",
        description="Backup DayPilot SQLite database and free local Ollama GPU VRAM.",
        triggers=["shutdown mode", "wind down mode", "end of day routine"],
        on_error="continue",
        builtin=True,
        steps=[
            RoutineStep(type="daypilot.backup", args={}),
            RoutineStep(type="ultron.vram.free", args={}),
        ],
    ),
]


def _routines_file() -> Path:
    return get_config_dir() / "routines.json"


def load_routines(path: Path | None = None) -> list[RoutineSpec]:
    """Return built-in routines merged with valid user-defined routines."""
    by_id: dict[str, RoutineSpec] = {r.id: r for r in BUILTIN_ROUTINES}
    p = path or _routines_file()
    if p.is_file():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                for item in raw:
                    spec = RoutineSpec.model_validate(item)
                    by_id[spec.id] = spec
        except Exception:
            pass
    return list(by_id.values())


def save_user_routine(spec: RoutineSpec, path: Path | None = None) -> RoutineSpec:
    """Persist a custom routine to ``routines.json``."""
    p = path or _routines_file()
    p.parent.mkdir(parents=True, exist_ok=True)
    existing: list[dict[str, Any]] = []
    if p.is_file():
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(data, list):
                existing = [
                    d for d in data if isinstance(d, dict) and d.get("id") != spec.id
                ]
        except Exception:
            existing = []
    out = spec.model_dump()
    out["builtin"] = False
    existing.append(out)
    p.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    return spec


def match_routine_trigger(
    text: str, *, routines: list[RoutineSpec] | None = None
) -> RoutineSpec | None:
    """Match a spoken or typed utterance against routine trigger phrases."""
    lower = (text or "").strip().lower()
    if not lower:
        return None
    for spec in routines or load_routines():
        for trig in spec.triggers:
            t = trig.strip().lower()
            if t and (lower == t or f"run {t}" in lower or f"activate {t}" in lower):
                return spec
    return None


def _default_executor(step: RoutineStep) -> dict[str, Any]:
    """Execute a single allowlisted routine step against live local services."""
    t, args = step.type, step.args
    if t == "theme.set":
        preset = str(args.get("preset") or "obsidian")
        return {
            "theme": preset,
            "client_action": {"type": "theme.set", "preset": preset},
        }
    if t == "persona.set":
        from ultron.personas import get_active_persona_id, set_active_persona_id

        prev = get_active_persona_id()
        new_p = set_active_persona_id(str(args.get("id") or "ultron"))
        return {"persona_id": new_p.id, "rollback": {"type": "persona.set", "id": prev}}
    if t == "daypilot.focus.start":
        from ultron.daypilot.models import FocusStartRequest
        from ultron.daypilot.repo import get_daypilot_repo

        repo = get_daypilot_repo()
        sess = repo.start_focus(
            FocusStartRequest(
                label=str(args.get("label") or "Deep Focus"),
                target_min=max(1, min(180, int(args.get("duration_min") or 25))),
            )
        )
        return {"session_id": sess.id, "label": sess.label, "status": sess.status}
    if t == "daypilot.focus.pause":
        from ultron.daypilot.models import FocusActionRequest
        from ultron.daypilot.repo import get_daypilot_repo

        repo = get_daypilot_repo()
        active = repo.get_active_focus()
        if not active or active.status != "running":
            return {"paused": False, "reason": "no_running_session"}
        sess = repo.focus_action(FocusActionRequest(action="pause"))
        return {"paused": True, "session_id": sess.id if sess else None}
    if t == "daypilot.block.start":
        from datetime import date, datetime

        from ultron.daypilot.models import TimeBlockCreate
        from ultron.daypilot.repo import OverlapError, get_daypilot_repo

        repo = get_daypilot_repo()
        now = datetime.now()
        start_m = now.hour * 60 + now.minute
        dur = max(15, min(240, int(args.get("duration_min") or 60)))
        end_m = min(1440, start_m + dur)
        title = str(args.get("title") or "Focus Block")
        category = str(args.get("category") or "life")
        try:
            blk = repo.create_block(
                TimeBlockCreate(
                    local_date=date.today().isoformat(),
                    start_min=start_m,
                    end_min=end_m,
                    category=category,
                    title=title,
                    protected=False,
                )
            )
            return {"block_id": blk.id, "title": blk.title}
        except OverlapError:
            return {"block_id": None, "skipped": "overlap"}
    if t == "daypilot.quiet_hours.toggle":
        from ultron.daypilot.models import SettingsPatch
        from ultron.daypilot.repo import get_daypilot_repo

        repo = get_daypilot_repo()
        cur = repo.get_settings()
        next_mode = not bool(cur.office_mode_active)
        updated = repo.patch_settings(SettingsPatch(office_mode_active=next_mode))
        return {"office_mode_active": updated.office_mode_active}
    if t == "daypilot.backup":
        from ultron.daypilot.backup import run_sqlite_backup
        from ultron.daypilot.repo import get_daypilot_repo

        log = run_sqlite_backup(get_daypilot_repo())
        return {"backup_path": log.backup_path, "integrity_ok": log.integrity_ok}
    if t == "daypilot.briefing":
        from ultron.daypilot.briefings import get_due_briefing
        from ultron.daypilot.repo import get_daypilot_repo

        b = get_due_briefing(get_daypilot_repo())
        return {"briefing": b}
    if t == "ultron.vram.free":
        from ultron.server import ultron_brain

        res = ultron_brain._free_vram() if hasattr(ultron_brain, "_free_vram") else {}
        return {"vram": res}
    if t == "pc.open_app":
        from ultron.server import pc_control

        return {"output": pc_control.open_app(str(args.get("name") or ""))}
    if t == "pc.media":
        from ultron.server import assistant_tools

        return {
            "output": assistant_tools.media_control(
                str(args.get("action") or "play_pause"),
                level=args.get("level"),
            )
        }
    if t == "pc.brightness":
        from ultron.server import assistant_tools

        return {
            "output": assistant_tools.set_brightness(int(args.get("level") or 70))
        }
    raise RuntimeError(f"Step type {t!r} requires explicit confirmation")


def run_routine(
    spec: RoutineSpec,
    *,
    dry_run: bool = False,
    confirmed: bool = False,
    executor: Any = None,
) -> dict[str, Any]:
    """Run (or dry-run) a RoutineSpec with per-step timing & rollback capture."""
    if spec.requires_confirmation() and not confirmed and not dry_run:
        return {
            "routine_id": spec.id,
            "name": spec.name,
            "requires_confirmation": True,
            "steps": [
                {"type": s.type, "args": s.args, "status": "pending"}
                for s in spec.steps
            ],
        }

    exec_fn = executor or _default_executor
    results: list[dict[str, Any]] = []
    rollbacks: list[dict[str, Any]] = []
    aborted = False

    for step in spec.steps:
        if dry_run:
            results.append(
                {
                    "type": step.type,
                    "args": step.args,
                    "status": "dry_run",
                    "duration_ms": 0,
                }
            )
            continue
        if aborted:
            results.append(
                {
                    "type": step.type,
                    "args": step.args,
                    "status": "skipped",
                    "duration_ms": 0,
                }
            )
            continue
        t0 = time.perf_counter()
        try:
            out = exec_fn(step)
            dur = round((time.perf_counter() - t0) * 1000, 1)
            if isinstance(out, dict) and out.get("rollback"):
                rollbacks.append(out["rollback"])
            results.append(
                {
                    "type": step.type,
                    "status": "ok",
                    "duration_ms": dur,
                    "detail": out,
                }
            )
        except Exception as exc:
            dur = round((time.perf_counter() - t0) * 1000, 1)
            results.append(
                {
                    "type": step.type,
                    "status": "failed",
                    "duration_ms": dur,
                    "error": str(exc),
                }
            )
            if spec.on_error == "abort":
                aborted = True

    return {
        "routine_id": spec.id,
        "name": spec.name,
        "dry_run": dry_run,
        "aborted": aborted,
        "ok": all(r["status"] in ("ok", "dry_run") for r in results),
        "steps": results,
        "rollback_available": bool(rollbacks),
        "rollbacks": rollbacks,
    }


routines_router = APIRouter(prefix="/v1/ultron/routines", tags=["routines"])


class _RunRoutineRequest(BaseModel):
    dry_run: bool = False
    confirmed: bool = False


@routines_router.get("")
def list_routines_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    return {"routines": [r.model_dump() for r in load_routines()]}


@routines_router.post("")
def upsert_routine_route(spec: RoutineSpec, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    saved = save_user_routine(spec)
    return {"saved": True, "routine": saved.model_dump()}


@routines_router.post("/{routine_id}/run")
def run_routine_route(
    routine_id: str, req: _RunRoutineRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    spec = next((r for r in load_routines() if r.id == routine_id), None)
    if spec is None:
        raise HTTPException(status_code=404, detail=f"Routine not found: {routine_id}")
    return run_routine(spec, dry_run=req.dry_run, confirmed=req.confirmed)
