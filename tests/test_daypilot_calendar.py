"""Phase 1 tests: DayPilot Calendar Engine, Migrations, .ics, & Atomic Apply-Plan."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.daypilot.models import (
    GoalCreate,
    ProposedDayPlan,
    ProposedPlanBlock,
    ProposedPlanTask,
    TaskCreate,
    TimeBlockCreate,
    VideoProjectCreate,
)
from ultron.daypilot.repo import SQLiteDayPilotRepo, set_daypilot_repo
from ultron.server.daypilot_routes import daypilot_router


def _make_client(tmp_path: Path) -> tuple[TestClient, SQLiteDayPilotRepo]:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot_cal.db")
    set_daypilot_repo(repo)
    app = FastAPI()
    app.include_router(daypilot_router)
    return TestClient(app), repo


def test_calendar_range_and_update_block_self_overlap_exclusion(
    tmp_path: Path,
) -> None:
    client, repo = _make_client(tmp_path)

    # Seed entities across 2026-12-21..2026-12-23
    blk = repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-21",
            start_min=10 * 60,
            end_min=11 * 60,
            category="youtube",
            title="[AI YT] Script Sprint",
        )
    )
    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-21",
            start_min=12 * 60,
            end_min=13 * 60,
            category="life",
            title="Lunch Break",
        )
    )
    repo.create_task(
        TaskCreate(
            title="[AI YT] Hook Draft",
            pillar="youtube",
            scheduled_date="2026-12-21",
        )
    )
    repo.create_video(
        VideoProjectCreate(
            channel_id="ch_ai_tech",
            title="Local LLMs 2026",
            format="long",
            target_publish_date="2026-12-22",
        )
    )
    repo.create_goal(
        GoalCreate(
            title="Ship 10 Videos",
            area="youtube_ai",
            target_date="2026-12-23",
            milestones=["Episode 1 Published"],
        )
    )

    # 1. Range aggregation
    resp = client.get(
        "/v1/daypilot/calendar",
        params={"start_date": "2026-12-21", "end_date": "2026-12-23"},
    )
    assert resp.status_code == 200
    days = resp.json()["days"]
    assert len(days) == 3
    assert len(days[0]["blocks"]) == 2
    assert len(days[0]["tasks"]) == 1
    assert len(days[1]["video_deadlines"]) == 1
    assert len(days[2]["milestones"]) == 1

    # 2. update_block shifting within its own interval must succeed (exclude_id)
    patch_ok = client.patch(
        f"/v1/daypilot/blocks/{blk.id}",
        json={"start_min": 10 * 60 + 15, "end_min": 11 * 60 + 15},
    )
    assert patch_ok.status_code == 200
    assert patch_ok.json()["block"]["start_min"] == 615

    # 3. update_block overlapping another block must return 409
    patch_conflict = client.patch(
        f"/v1/daypilot/blocks/{blk.id}",
        json={"start_min": 12 * 60 + 15, "end_min": 12 * 60 + 45},
    )
    assert patch_conflict.status_code == 409


def test_apply_template_weekday_and_weekend_and_clone_yesterday(
    tmp_path: Path,
) -> None:
    client, repo = _make_client(tmp_path)

    # Apply weekend blueprint to 2026-12-20
    wknd_resp = client.post(
        "/v1/daypilot/calendar/apply-template",
        json={"template": "weekend", "start_date": "2026-12-20", "days": 1},
    )
    assert wknd_resp.status_code == 200
    assert len(wknd_resp.json()["created"]) >= 4

    # Re-applying to same date skips all overlaps cleanly
    wknd_dup = client.post(
        "/v1/daypilot/calendar/apply-template",
        json={"template": "weekend", "start_date": "2026-12-20", "days": 1},
    )
    assert wknd_dup.status_code == 200
    assert len(wknd_dup.json()["created"]) == 0
    assert len(wknd_dup.json()["skipped_conflicts"]) >= 4

    # Clone yesterday: add one done-linked block on 2026-12-20
    done_task = repo.create_task(
        TaskCreate(title="Finished item", pillar="life", scheduled_date="2026-12-20")
    )
    from ultron.daypilot.models import TaskUpdate

    repo.update_task(done_task.id, TaskUpdate(status="done"))
    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-20",
            start_min=18 * 60,
            end_min=18 * 60 + 30,
            category="life",
            title="Already Done Task Block",
            task_id=done_task.id,
        )
    )

    clone_resp = client.post(
        "/v1/daypilot/calendar/clone-yesterday",
        json={"target_date": "2026-12-21", "include_protected": False},
    )
    assert clone_resp.status_code == 200
    cloned_titles = [b["title"] for b in clone_resp.json()["created"]]
    assert "Weekend YouTube Creative Block" in cloned_titles
    assert "Already Done Task Block" not in cloned_titles
    assert "Slow Morning & Movement" not in cloned_titles  # protected excluded


def test_ics_export_privacy_and_import_dedup_and_size_limit(tmp_path: Path) -> None:
    client, repo = _make_client(tmp_path)

    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-21",
            start_min=9 * 60,
            end_min=12 * 60,
            category="office",
            title="Confidential Innodata Sync",
            protected=True,
        )
    )
    repo.create_block(
        TimeBlockCreate(
            local_date="2026-12-21",
            start_min=18 * 60 + 45,
            end_min=19 * 60 + 45,
            category="youtube",
            title="[AI YT] Record Demo",
        )
    )

    # Default export excludes office blocks
    exp_default = client.get(
        "/v1/daypilot/calendar/export.ics",
        params={"start_date": "2026-12-21", "end_date": "2026-12-21"},
    )
    assert exp_default.status_code == 200
    assert "Confidential Innodata Sync" not in exp_default.text
    assert "[AI YT] Record Demo" in exp_default.text

    # Explicit include_office=true includes office blocks
    exp_inc = client.get(
        "/v1/daypilot/calendar/export.ics",
        params={
            "start_date": "2026-12-21",
            "end_date": "2026-12-21",
            "include_office": "true",
        },
    )
    assert exp_inc.status_code == 200
    assert "Confidential Innodata Sync" in exp_inc.text

    # Import ICS with folded line, UTC Z, all-day VALUE=DATE, and UID dedup
    ics_payload = (
        "BEGIN:VCALENDAR\r\n"
        "VERSION:2.0\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:ext-evt-1@example.com\r\n"
        "DTSTART:20261222T043000Z\r\n"
        "DTEND:20261222T053000Z\r\n"
        "SUMMARY:Folded Event \r\n"
        " Title Here\r\n"
        "END:VEVENT\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:ext-allday-1@example.com\r\n"
        "DTSTART;VALUE=DATE:20261223\r\n"
        "SUMMARY:Family Holiday\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    )
    imp1 = client.post(
        "/v1/daypilot/calendar/import-ics",
        json={"ics_content": ics_payload},
    )
    assert imp1.status_code == 200
    assert imp1.json()["imported_count"] == 2
    imported_titles = [b["title"] for b in imp1.json()["imported"]]
    assert any("Folded Event Title Here" in t for t in imported_titles)
    assert "[All-Day] Family Holiday" in imported_titles

    # Re-importing the exact same ICS updates existing UIDs instead of duplicating
    imp2 = client.post(
        "/v1/daypilot/calendar/import-ics",
        json={"ics_content": ics_payload},
    )
    assert imp2.status_code == 200
    assert imp2.json()["imported_count"] == 0
    assert imp2.json()["updated_count"] == 2

    # Oversized > 1 MB payload rejected with 413
    huge = "X" * (1024 * 1024 + 64)
    imp_huge = client.post(
        "/v1/daypilot/calendar/import-ics",
        json={"ics_content": huge},
    )
    assert imp_huge.status_code == 413


def test_apply_day_plan_partial_toggle_and_atomic_rollback(tmp_path: Path) -> None:
    client, repo = _make_client(tmp_path)

    # Pre-seed 3 Top-3 tasks on 2026-12-25 so adding another 'core' task hits Top-3 cap
    for i in range(3):
        repo.create_task(
            TaskCreate(
                title=f"Existing Core {i}",
                pillar="life",
                priority_tier="core",
                scheduled_date="2026-12-25",
            )
        )

    plan = ProposedDayPlan(
        local_date="2026-12-25",
        rationale="Test rollback",
        blocks=[
            ProposedPlanBlock(
                local_date="2026-12-25",
                start_min=10 * 60,
                end_min=11 * 60,
                category="youtube",
                title="Should Rollback Block",
            )
        ],
        new_tasks=[
            ProposedPlanTask(
                title="4th Core Task Violates Cap",
                pillar="youtube",
                priority_tier="core",
                scheduled_date="2026-12-25",
            )
        ],
    )
    pending = repo.create_pending_action(
        kind="day_plan",
        summary="Test Day Plan",
        payload=plan.model_dump(),
    )

    # Applying full plan fails with 409 AND rolls back cleanly (zero blocks created!)
    fail_resp = client.post(
        "/v1/daypilot/actions/apply-plan",
        json={"action_id": pending.action_id},
    )
    assert fail_resp.status_code == 409
    assert repo.list_blocks(local_date="2026-12-25") == []

    # Partial toggle: uncheck the violating task, keep block 0 -> succeeds!
    ok_resp = client.post(
        "/v1/daypilot/actions/apply-plan",
        json={
            "action_id": pending.action_id,
            "selected_block_indices": [0],
            "selected_task_indices": [],
        },
    )
    assert ok_resp.status_code == 200
    assert len(ok_resp.json()["result"]["created_blocks"]) == 1
    assert len(repo.list_blocks(local_date="2026-12-25")) == 1

    # Idempotent re-apply
    dup_resp = client.post(
        "/v1/daypilot/actions/apply-plan",
        json={"action_id": pending.action_id},
    )
    assert dup_resp.status_code == 200
    assert dup_resp.json()["already_applied"] is True
    assert len(repo.list_blocks(local_date="2026-12-25")) == 1
