"""Tests for Plan 14 Phase 1.3: Automations & Routines Engine."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from ultron.server.routines_engine import (
    RoutineSpec,
    RoutineStep,
    load_routines,
    match_routine_trigger,
    run_routine,
    save_user_routine,
)


def test_disallowed_step_type_rejected() -> None:
    with pytest.raises(ValidationError):
        RoutineSpec(
            id="bad-shell",
            name="Bad",
            steps=[RoutineStep(type="shell.exec", args={"cmd": "rm -rf /"})],
        )


def test_dry_run_has_zero_side_effects() -> None:
    called: list[str] = []
    spec = next(r for r in load_routines() if r.id == "focus-mode")
    res = run_routine(
        spec,
        dry_run=True,
        executor=lambda s: called.append(s.type) or {},
    )
    assert res["ok"] is True and res["dry_run"] is True
    assert called == []
    assert all(s["status"] == "dry_run" for s in res["steps"])


def test_abort_on_error_skips_remaining_and_captures_rollback() -> None:
    spec = RoutineSpec(
        id="abort-test",
        name="Abort Test",
        on_error="abort",
        steps=[
            RoutineStep(type="persona.set", args={"id": "jarvis"}),
            RoutineStep(type="daypilot.backup", args={}),
            RoutineStep(type="ultron.vram.free", args={}),
        ],
    )

    def fake_exec(step: RoutineStep) -> dict:
        if step.type == "persona.set":
            return {
                "persona_id": "jarvis",
                "rollback": {"type": "persona.set", "id": "ultron"},
            }
        if step.type == "daypilot.backup":
            raise RuntimeError("disk full")
        return {"ok": True}

    res = run_routine(spec, executor=fake_exec)
    assert res["aborted"] is True and res["ok"] is False
    assert [s["status"] for s in res["steps"]] == ["ok", "failed", "skipped"]
    assert res["rollback_available"] is True
    assert res["rollbacks"] == [{"type": "persona.set", "id": "ultron"}]


def test_destructive_step_requires_confirmation_and_trigger_match(
    tmp_path: Path,
) -> None:
    spec = RoutineSpec(
        id="close-work",
        name="Close Work",
        triggers=["close work"],
        steps=[RoutineStep(type="pc.close_app", args={"name": "notepad"})],
    )
    save_user_routine(spec, path=tmp_path / "routines.json")
    loaded = load_routines(path=tmp_path / "routines.json")
    assert match_routine_trigger("activate close work", routines=loaded) is not None

    gated = run_routine(spec)
    assert gated.get("requires_confirmation") is True
