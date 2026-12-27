"""Tests for Plan 14 Phase 3.1 (External Calendar Sync) & 3.2 (Health Center)."""

from __future__ import annotations

from pathlib import Path

from ultron.daypilot.external_sync import (
    ExternalEvent,
    get_sync_status,
    reconcile_external_events,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo
from ultron.server.health_center import collect_full_health


def test_external_calendar_sync_create_update_skip_and_cancel(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(tmp_path / "daypilot.db")
    ev1 = ExternalEvent(
        external_id="gcal_1",
        etag="v1",
        title="Team Standup",
        local_date="2026-12-27",
        start_min=10 * 60,
        end_min=10 * 60 + 30,
    )
    r1 = reconcile_external_events(repo, [ev1], sync_token="tok_1")
    assert r1["created"] == 1 and r1["sync_token"] == "tok_1"

    # Unchanged etag skips cleanly
    r2 = reconcile_external_events(repo, [ev1], sync_token="tok_2")
    assert r2["skipped"] == 1 and r2["created"] == 0

    # Updated etag updates existing block
    ev1_v2 = ev1.model_copy(update={"etag": "v2", "title": "Team Standup (Moved)"})
    r3 = reconcile_external_events(repo, [ev1_v2], sync_token="tok_3")
    assert r3["updated"] == 1
    assert repo.list_blocks(local_date="2026-12-27")[0].title == "Team Standup (Moved)"

    # Cancelled event deletes mapped block
    ev1_cancel = ev1_v2.model_copy(update={"cancelled": True})
    r4 = reconcile_external_events(repo, [ev1_cancel], sync_token="tok_4")
    assert r4["deleted"] == 1
    assert repo.list_blocks(local_date="2026-12-27") == []

    st = get_sync_status(repo)
    assert st["connected"] is True and st["sync_token"] == "tok_4"


def test_full_health_center_snapshot() -> None:
    snap = collect_full_health(bypass_cache=True)
    assert "daemon" in snap and "brain" in snap and "daypilot" in snap
    assert snap["routines"]["count"] >= 3
