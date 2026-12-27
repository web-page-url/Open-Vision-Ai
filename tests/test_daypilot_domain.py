"""Phase 1 unit tests for DayPilot pure domain modules & SQLite WAL repository."""

from __future__ import annotations

from pathlib import Path

import pytest

from ultron.daypilot.capacity import detect_rollover_items, validate_no_overlap
from ultron.daypilot.indicators import compute_friction_radar, compute_indicators
from ultron.daypilot.models import (
    EnergyLog,
    FocusActionRequest,
    FocusStartRequest,
    HabitCreate,
    HabitLogCreate,
    TaskCreate,
    TaskUpdate,
    TimeBlock,
    TimeBlockCreate,
    VideoProjectCreate,
    VideoProjectUpdate,
)
from ultron.daypilot.privacy import sanitize_for_ai
from ultron.daypilot.repo import OverlapError, SQLiteDayPilotRepo, WipLimitError
from ultron.daypilot.sleep import (
    evaluate_sleep,
    is_in_quiet_hours,
    sleep_opportunity_minutes,
)
from ultron.daypilot.wip import next_micro_step_for_video


def test_cross_midnight_sleep_calculation() -> None:
    assert sleep_opportunity_minutes("22:30", "06:15") == 465
    ev = evaluate_sleep("22:30", "06:15", target_min=465)
    assert ev.hours_label == "7h 45m"
    assert ev.gentle_flag is False

    short_ev = evaluate_sleep("23:30", "06:00", target_min=465)
    assert short_ev.minutes == 390
    assert short_ev.gentle_flag is True


def test_quiet_hours_cross_midnight() -> None:
    assert is_in_quiet_hours("22:30", "22:00", "06:15") is True
    assert is_in_quiet_hours("05:59", "22:00", "06:15") is True
    assert is_in_quiet_hours("06:15", "22:00", "06:15") is False
    assert is_in_quiet_hours("14:00", "22:00", "06:15") is False


def test_overlap_validation_returns_conflict_and_suggestions() -> None:
    existing = [
        TimeBlock(
            id="b1",
            local_date="2026-12-21",
            start_min=540,  # 09:00
            end_min=780,  # 13:00
            category="office",
            title="Office Block 1",
            protected=True,
        )
    ]
    conflict = validate_no_overlap(existing, 600, 660)
    assert conflict is not None
    assert conflict.conflicting_block.id == "b1"
    assert len(conflict.suggestions) >= 1
    assert validate_no_overlap(existing, 780, 840) is None


def test_fail_closed_career_privacy_gate() -> None:
    sample = {
        "tasks": [
            {
                "id": "t1",
                "title": "Priority office deliverable #1",
                "pillar": "office",
                "career_restricted": True,
            },
            {
                "id": "t2",
                "title": "Script AI Short",
                "pillar": "youtube",
                "career_restricted": False,
            },
            {
                "id": "t3",
                "title": "Private note",
                "pillar": "life",
                "career_restricted": True,
            },
        ],
        "blocks": [
            {"id": "b1", "title": "Innodata Remote", "category": "office"},
            {"id": "b2", "title": "Evening Creator", "category": "youtube"},
        ],
        "goals": [
            {"id": "g1", "title": "Office milestone", "area": "career"},
            {"id": "g2", "title": "AI Shorts", "area": "youtube_ai"},
        ],
    }
    # 1. Offline mode blocks everything
    assert sanitize_for_ai(sample, ai_mode="offline", egress="local") is None
    assert sanitize_for_ai(sample, ai_mode="offline", egress="cloud") is None

    # 2. Local mode blocks cloud egress (protects against cloud fallback)
    assert sanitize_for_ai(sample, ai_mode="local", egress="cloud") is None
    assert sanitize_for_ai(sample, ai_mode="local", egress="local") is not None

    # 3. Cloud mode strips ALL office/career rows and wraps remaining text
    sanitized = sanitize_for_ai(sample, ai_mode="cloud", egress="cloud")
    assert sanitized is not None
    assert len(sanitized["tasks"]) == 1
    assert sanitized["tasks"][0]["id"] == "t2"
    assert (
        "<untrusted_user_content>Script AI Short</untrusted_user_content>"
        == sanitized["tasks"][0]["title"]
    )
    assert len(sanitized["blocks"]) == 1
    assert sanitized["blocks"][0]["id"] == "b2"
    assert len(sanitized["goals"]) == 1
    assert sanitized["goals"][0]["id"] == "g2"


def test_repo_top3_cap_rollover_and_wip_guard(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    today = "2026-12-21"

    # Top-3 cap: 1 Frog + 2 Core allowed, 2nd Frog or 4th Top-3 rejected
    t1 = repo.create_task(
        TaskCreate(
            title="Frog",
            pillar="office",
            priority_tier="frog",
            is_frog=True,
            scheduled_date=today,
        )
    )
    assert t1.career_restricted is True
    repo.create_task(
        TaskCreate(
            title="Core 1", pillar="youtube", priority_tier="core", scheduled_date=today
        )
    )
    repo.create_task(
        TaskCreate(
            title="Core 2", pillar="life", priority_tier="core", scheduled_date=today
        )
    )

    with pytest.raises(ValueError, match="Top-3"):
        repo.create_task(
            TaskCreate(
                title="Core 3",
                pillar="life",
                priority_tier="core",
                scheduled_date=today,
            )
        )

    with pytest.raises(ValueError, match="Frog"):
        repo.create_task(
            TaskCreate(
                title="Second Frog",
                pillar="life",
                priority_tier="frog",
                is_frog=True,
                scheduled_date=today,
            )
        )

    # Rollover detection for prior date
    repo.create_task(
        TaskCreate(
            title="Yesterday task", pillar="youtube", scheduled_date="2026-12-20"
        )
    )
    rollover = detect_rollover_items(repo.list_tasks(), today)
    assert len(rollover) == 1
    assert rollover[0].title == "Yesterday task"

    # Time-block overlap raises OverlapError
    repo.create_block(
        TimeBlockCreate(
            local_date=today,
            start_min=540,
            end_min=660,
            category="office",
            title="Work",
        )
    )
    with pytest.raises(OverlapError):
        repo.create_block(
            TimeBlockCreate(
                local_date=today,
                start_min=600,
                end_min=720,
                category="youtube",
                title="Clash",
            )
        )

    # YouTube WIP limit (default 2 active videos per channel)
    repo.create_video(
        VideoProjectCreate(channel_id="ch_ai_tech", title="Vid 1", stage="research")
    )
    repo.create_video(
        VideoProjectCreate(channel_id="ch_ai_tech", title="Vid 2", stage="script")
    )
    with pytest.raises(WipLimitError):
        repo.create_video(
            VideoProjectCreate(channel_id="ch_ai_tech", title="Vid 3", stage="record")
        )

    # Idea stage is NOT counted in WIP
    v_idea = repo.create_video(
        VideoProjectCreate(channel_id="ch_ai_tech", title="Idea 1", stage="idea")
    )
    assert v_idea.stage == "idea"

    # Channel B text-free QA guardrail
    ent = repo.create_video(
        VideoProjectCreate(channel_id="ch_entertainment", title="Hero Ep 1", stage="qa")
    )
    with pytest.raises(ValueError, match="Text-Free"):
        repo.update_video(ent.id, VideoProjectUpdate(stage="published"))
    published = repo.update_video(
        ent.id,
        VideoProjectUpdate(
            stage="published",
            text_free_verified=True,
            asset_license_notes="All SFX royalty-free",
        ),
    )
    assert published.stage == "published"

    ch_b = next(c for c in repo.list_channels() if c.id == "ch_entertainment")
    step = next_micro_step_for_video(ent, ch_b)
    assert step["pillar"] == "youtube"
    assert "[Ent YT]" in step["title"]


def test_repo_demo_seed_idempotent_actions_and_indicators(tmp_path: Path) -> None:
    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    real_task = repo.create_task(
        TaskCreate(title="My Real Task", pillar="life", scheduled_date="2026-12-21")
    )

    seeded = repo.seed_demo_data()
    assert seeded["tasks"] == 3
    assert len(repo.list_tasks()) == 4

    # Clearing demo data preserves real tasks
    repo.clear_demo_data()
    remaining = repo.list_tasks()
    assert len(remaining) == 1
    assert remaining[0].id == real_task.id

    # Idempotent pending action apply
    act = repo.create_pending_action(
        "create_task",
        "Create focus task",
        {"title": "Proposed task", "pillar": "youtube", "scheduled_date": "2026-12-21"},
    )
    first = repo.apply_pending_action(act.action_id)
    second = repo.apply_pending_action(act.action_id)
    assert first.status == "applied"
    assert second.status == "applied"
    assert len([t for t in repo.list_tasks() if t.title == "Proposed task"]) == 1

    # Friction radar + 5 separate indicators
    repo.update_task(
        real_task.id, TaskUpdate(postpone=True, delay_reason="Unclear first step")
    )
    repo.update_task(real_task.id, TaskUpdate(postpone=True, delay_reason="Low energy"))
    friction = compute_friction_radar(repo.list_tasks())
    assert len(friction) == 1
    assert friction[0].postpone_count == 2

    h = repo.create_habit(HabitCreate(title="Exercise", target_min=25))
    repo.log_habit(
        HabitLogCreate(habit_id=h.id, local_date="2026-12-21", status="grace")
    )
    repo.upsert_energy_log(
        EnergyLog(
            local_date="2026-12-21",
            morning_energy=4,
            bedtime_hhmm="22:30",
            wake_hhmm="06:15",
        )
    )
    sess = repo.start_focus(FocusStartRequest(label="Deep Work", target_min=25))
    repo.update_focus(FocusActionRequest(action="complete", session_id=sess.id))

    metrics = compute_indicators(
        tasks=repo.list_tasks(),
        blocks=repo.list_blocks(),
        focus_sessions=repo.list_focus_sessions(),
        habits=repo.list_habits(),
        habit_logs=repo.list_habit_logs(),
        energy_logs=repo.list_energy_logs(),
        date_from="2026-12-01",
        date_to="2026-12-21",
    )
    assert [m.key for m in metrics] == [
        "execution",
        "focus",
        "consistency",
        "balance",
        "recovery",
    ]
    cons = next(m for m in metrics if m.key == "consistency")
    assert cons.value == 100.0  # grace day preserves consistency
    rec = next(m for m in metrics if m.key == "recovery")
    assert rec.value == 465.0


def test_backup_wipe_restore_and_quiet_reminders(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    from ultron.daypilot.backup import (
        export_snapshot,
        restore_backup_into_repo,
        run_sqlite_backup,
        verify_restore_backup,
    )
    from ultron.daypilot.notifications import (
        ack_reminder,
        dispatch_due_jobs,
        enqueue_reminder,
    )

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    repo.create_task(
        TaskCreate(title="Survive wipe", pillar="youtube", scheduled_date="2026-12-21")
    )
    bkp = run_sqlite_backup(repo, backup_dir=tmp_path / "backups")
    assert bkp.verified is True

    # Wipe active DB tasks completely
    for t in repo.list_tasks():
        repo.delete_task(t.id)
    assert len(repo.list_tasks()) == 0

    # Restore from backup & verify row count + FK integrity
    ok, counts = verify_restore_backup(Path(bkp.backup_path))
    assert ok is True
    assert counts["dp_tasks"] == 1
    restore_backup_into_repo(repo, Path(bkp.backup_path))
    assert [t.title for t in repo.list_tasks()] == ["Survive wipe"]

    # JSON & Markdown exports always work with stdlib
    j_name, j_txt = export_snapshot(repo, fmt="json")
    m_name, m_txt = export_snapshot(repo, fmt="markdown")
    assert j_name.endswith(".json") and "Survive wipe" in j_txt
    assert m_name.endswith(".md") and "Survive wipe" in m_txt

    # Quiet-hours & idempotent reminders (22:30 IST = 17:00 UTC -> suppressed)
    quiet_utc = datetime(2026, 12, 21, 17, 0, tzinfo=timezone.utc)
    enqueue_reminder(
        repo,
        idempotency_key="evening-1",
        title="Wind down",
        body="Bedtime soon",
        scheduled_for_utc="2026-12-21T16:55:00+00:00",
    )
    due_q, is_quiet = dispatch_due_jobs(repo, now_utc=quiet_utc)
    assert is_quiet is True
    assert due_q == []

    # Daytime IST (10:00 IST = 04:30 UTC -> delivered once, idempotent)
    day_utc = datetime(2026, 12, 21, 4, 30, tzinfo=timezone.utc)
    r1 = enqueue_reminder(
        repo,
        idempotency_key="day-1",
        title="Hydrate",
        body="Take a 2m break",
        scheduled_for_utc="2026-12-21T04:25:00+00:00",
    )
    r2 = enqueue_reminder(
        repo,
        idempotency_key="day-1",
        title="Hydrate",
        body="Take a 2m break",
        scheduled_for_utc="2026-12-21T04:25:00+00:00",
    )
    assert r1.id == r2.id
    due_d, is_quiet_d = dispatch_due_jobs(repo, now_utc=day_utc)
    assert is_quiet_d is False
    assert len(due_d) == 1
    # Second dispatch does not re-fire (max 1 overdue nudge)
    due_d2, _ = dispatch_due_jobs(repo, now_utc=day_utc)
    assert due_d2 == []
    acked = ack_reminder(repo, r1.id)
    assert acked.status == "acked"


def test_brain_bridge_fail_closed_zero_career_leak(tmp_path: Path) -> None:
    from ultron.daypilot.brain_bridge import (
        build_daypilot_context_for_brain,
        is_daypilot_query,
    )
    from ultron.daypilot.models import DayPilotSettingsUpdate
    from ultron.daypilot.repo import local_today_str

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    today = local_today_str()
    repo.create_task(
        TaskCreate(
            title="SECRET_OFFICE_DELIVERABLE_XYZ",
            pillar="office",
            scheduled_date=today,
        )
    )
    repo.create_task(
        TaskCreate(
            title="Script AI Agent Short",
            pillar="youtube",
            scheduled_date=today,
        )
    )

    assert is_daypilot_query("What are my today's tasks in DayPilot?") is True
    assert is_daypilot_query("Tell me a joke about cats") is False

    # Default ai_mode="offline": zero context leaves to either local or cloud
    assert build_daypilot_context_for_brain(egress="local", repo=repo) is None
    assert build_daypilot_context_for_brain(egress="cloud", repo=repo) is None

    # ai_mode="local": local allowed, cloud egress blocked (protects fallback)
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="local"))
    assert build_daypilot_context_for_brain(egress="cloud", repo=repo) is None
    local_ctx = build_daypilot_context_for_brain(egress="local", repo=repo)
    assert local_ctx is not None and "Script AI Agent Short" in local_ctx

    # ai_mode="cloud": office/career task MUST NOT appear in cloud context
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="cloud"))
    cloud_ctx = build_daypilot_context_for_brain(egress="cloud", repo=repo)
    assert cloud_ctx is not None
    assert "SECRET_OFFICE_DELIVERABLE_XYZ" not in cloud_ctx
    assert (
        "<untrusted_user_content>Script AI Agent Short</untrusted_user_content>"
        in cloud_ctx
    )


def test_c1_office_focus_label_and_friction_stripped_on_cloud_egress(
    tmp_path: Path,
) -> None:
    from ultron.daypilot.brain_bridge import build_daypilot_context_for_brain
    from ultron.daypilot.models import (
        DayPilotSettingsUpdate,
        FocusStartRequest,
        TaskUpdate,
    )
    from ultron.daypilot.repo import local_today_str

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="cloud"))
    today = local_today_str()

    office_task = repo.create_task(
        TaskCreate(
            title="CONFIDENTIAL_OFFICE_CLIENT_ABC",
            pillar="office",
            scheduled_date=today,
        )
    )
    # Postpone twice so it enters Friction Radar
    repo.update_task(office_task.id, TaskUpdate(postpone=True))
    repo.update_task(office_task.id, TaskUpdate(postpone=True))

    # Start focus linked to the office task
    repo.start_focus(
        FocusStartRequest(
            task_id=office_task.id,
            label="SECRET_OFFICE_FOCUS_LABEL",
            target_min=25,
        )
    )
    cloud_ctx = build_daypilot_context_for_brain(egress="cloud", repo=repo)
    assert cloud_ctx is not None
    assert "CONFIDENTIAL_OFFICE_CLIENT_ABC" not in cloud_ctx
    assert "SECRET_OFFICE_FOCUS_LABEL" not in cloud_ctx

    # Non-office focus label IS wrapped in untrusted tags
    yt_task = repo.create_task(
        TaskCreate(title="Edit AI Short", pillar="youtube", scheduled_date=today)
    )
    repo.start_focus(
        FocusStartRequest(
            task_id=yt_task.id,
            label="Edit AI Short Sprint",
            target_min=25,
        )
    )
    cloud_ctx2 = build_daypilot_context_for_brain(egress="cloud", repo=repo)
    assert cloud_ctx2 is not None
    assert (
        "<untrusted_user_content>Edit AI Short Sprint</untrusted_user_content>"
        in cloud_ctx2
    )


def test_c3_materialize_does_not_swallow_reminders(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    from ultron.daypilot.notifications import (
        dispatch_due_jobs,
        materialize_daily_reminders,
    )

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    # 17:35 IST = 12:05 UTC -> 17:30 Office Shutdown should be due
    now_utc = datetime(2026, 12, 21, 12, 5, tzinfo=timezone.utc)
    materialize_daily_reminders(repo, now_utc=now_utc)
    # Polling client MUST receive it (server scheduler didn't consume it)
    due, is_quiet = dispatch_due_jobs(repo, now_utc=now_utc)
    assert is_quiet is False
    assert any("Office Shutdown" in r.title for r in due)


def test_c4_daily_backup_ist_utc_boundary_no_storm(tmp_path: Path) -> None:
    from datetime import datetime, timezone

    from ultron.daypilot.backup import maybe_run_daily_backup

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    bdir = tmp_path / "backups"
    # 00:30 IST on Dec 22 = 19:00 UTC on Dec 21
    t1 = datetime(2026, 12, 21, 19, 0, tzinfo=timezone.utc)
    b1 = maybe_run_daily_backup(repo, now_utc=t1, backup_dir=bdir)
    assert b1 is not None
    # Override created_at to 19:00 UTC (which is Dec 22 IST)
    with repo._conn() as conn:  # noqa: SLF001
        conn.execute(
            "UPDATE dp_backup_logs SET created_at = ? WHERE id = ?",
            (t1.isoformat(), b1.id),
        )
    # 5 minutes later (00:35 IST on Dec 22): must NOT re-run
    t2 = datetime(2026, 12, 21, 19, 5, tzinfo=timezone.utc)
    b2 = maybe_run_daily_backup(repo, now_utc=t2, backup_dir=bdir)
    assert b2 is None


def test_c5_focus_indicator_date_range_and_exclude_career(tmp_path: Path) -> None:
    from ultron.daypilot.indicators import compute_indicators
    from ultron.daypilot.models import FocusSession

    old_session = FocusSession(
        id="foc_old",
        label="Old sprint",
        started_at_utc="2026-01-01T05:00:00+00:00",
        target_sec=1500,
        status="completed",
        elapsed_sec=1500,
        remaining_sec=0,
    )
    in_range = FocusSession(
        id="foc_new",
        label="Recent sprint",
        started_at_utc="2026-12-20T05:00:00+00:00",
        target_sec=1500,
        status="completed",
        elapsed_sec=1500,
        remaining_sec=0,
    )
    metrics = compute_indicators(
        tasks=[],
        blocks=[],
        focus_sessions=[old_session, in_range],
        habits=[],
        habit_logs=[],
        energy_logs=[],
        date_from="2026-12-15",
        date_to="2026-12-21",
        tz_name="Asia/Kolkata",
    )
    focus_m = next(m for m in metrics if m.key == "focus")
    assert focus_m.sample_size == 1


def test_frog_demotion_dismissed_action_and_brain_tools(tmp_path: Path) -> None:
    from ultron.daypilot.brain_bridge import (
        daypilot_tool_dispatch,
        detect_deterministic_voice_shortcut,
    )
    from ultron.daypilot.models import DayPilotSettingsUpdate, TaskUpdate

    repo = SQLiteDayPilotRepo(db_path=tmp_path / "daypilot.db")
    repo.update_settings(DayPilotSettingsUpdate(ai_mode="cloud"))
    frog = repo.create_task(
        TaskCreate(
            title="Hard Frog",
            pillar="youtube",
            priority_tier="frog",
            is_frog=True,
            scheduled_date="2026-12-21",
        )
    )
    assert frog.is_frog is True
    # Demoting priority_tier="normal" MUST clear is_frog so a new Frog can be set
    demoted = repo.update_task(frog.id, TaskUpdate(priority_tier="normal"))
    assert demoted.is_frog is False
    frog2 = repo.create_task(
        TaskCreate(
            title="New Frog",
            pillar="youtube",
            priority_tier="frog",
            is_frog=True,
            scheduled_date="2026-12-21",
        )
    )
    assert frog2.is_frog is True

    # Dismissed pending action cannot be applied
    act = repo.create_pending_action(
        "toggle_heavy_workday", "Enable light evening", {"enabled": True}
    )
    dismissed = repo.dismiss_pending_action(act.action_id)
    assert dismissed.status == "dismissed"
    with pytest.raises(ValueError, match="dismissed"):
        repo.apply_pending_action(act.action_id)

    # Brain tools dispatch (all 4 tools)
    t1 = daypilot_tool_dispatch("daypilot_today_summary", {}, egress="cloud", repo=repo)
    t2 = daypilot_tool_dispatch(
        "daypilot_youtube_status", {}, egress="cloud", repo=repo
    )
    t3 = daypilot_tool_dispatch(
        "daypilot_insights_summary", {"days": 14}, egress="cloud", repo=repo
    )
    t4 = daypilot_tool_dispatch(
        "daypilot_propose_action",
        {
            "kind": "toggle_heavy_workday",
            "summary": "Light evening mode",
            "payload": {"enabled": True},
        },
        egress="cloud",
        repo=repo,
    )
    assert "context" in t1 and "local_date" in t1["context"]
    assert "channels" in t2
    assert len(t3["indicators"]) == 5
    assert t4["status"] == "pending"

    # Deterministic voice shortcuts
    short = detect_deterministic_voice_shortcut(
        "start a 25 minute focus timer", repo=repo
    )
    assert short is not None and short["kind"] == "start_focus"
    short2 = detect_deterministic_voice_shortcut(
        "I'm stuck, run 10-minute restart", repo=repo
    )
    assert short2 is not None and short2["kind"] == "start_focus"
    short3 = detect_deterministic_voice_shortcut(
        "enable heavy workday mode", repo=repo
    )
    assert short3 is not None and short3["kind"] == "toggle_heavy_workday"
