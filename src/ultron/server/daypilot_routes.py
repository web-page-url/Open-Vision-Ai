"""FastAPI router for DayPilot (/v1/daypilot/*).

Protected by ``check_ultron_request`` from ``ultron_guard.py`` (Origin CSRF,
Host / Tailscale phone-link verification, owner_lock, Content-Type).
"""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ultron.daypilot.ai_context import run_llm_daypilot_coach
from ultron.daypilot.backup import (
    export_snapshot,
    restore_backup_into_repo,
    run_sqlite_backup,
    verify_restore_backup,
)
from ultron.daypilot.calendar_engine import (
    MAX_ICS_BYTES,
    build_calendar_range,
    export_blocks_to_ics,
    materialize_template_blocks,
    parse_ics_events,
    select_clone_yesterday_blocks,
)
from ultron.daypilot.capacity import compute_creator_capacity, detect_rollover_items
from ultron.daypilot.indicators import compute_friction_radar, compute_indicators
from ultron.daypilot.models import (
    ApplyPlanRequest,
    ApplyTemplateRequest,
    ChannelUpdate,
    CloneYesterdayRequest,
    CommitmentCreate,
    CommitmentUpdate,
    DailyCheckin,
    DayPilotSettingsUpdate,
    DistractionCreate,
    EnergyLog,
    FocusActionRequest,
    FocusStartRequest,
    GoalCreate,
    GoalUpdate,
    HabitCreate,
    HabitLogCreate,
    LearningItemCreate,
    LearningItemUpdate,
    TaskCreate,
    TaskUpdate,
    TimeBlockCreate,
    TimeBlockUpdate,
    VideoProjectCreate,
    VideoProjectUpdate,
    WellnessUpdate,
)
from ultron.daypilot.notifications import ack_reminder, dispatch_due_jobs
from ultron.daypilot.repo import (
    OverlapError,
    WipLimitError,
    get_daypilot_repo,
    local_today_str,
)
from ultron.daypilot.sleep import evaluate_sleep
from ultron.daypilot.wip import next_micro_step_for_video
from ultron.server.ultron_guard import check_ultron_request

daypilot_router = APIRouter(prefix="/v1/daypilot", tags=["daypilot"])


class _ApplyActionRequest(BaseModel):
    action_id: str


class _CoachRequest(BaseModel):
    prompt: str = ""
    playbook: str | None = None
    persona: str = "jarvis"


class _MilestoneToggleRequest(BaseModel):
    done: bool


class _DemoToggleRequest(BaseModel):
    enabled: bool


class _ExportRequest(BaseModel):
    format: str = "json"
    passphrase: str | None = None


@daypilot_router.get("/today")
def get_today(
    request: Request,
    local_date: str | None = Query(default=None),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    today = local_date or local_today_str(settings.timezone)

    all_tasks = repo.list_tasks()
    today_tasks = [
        t for t in all_tasks if t.scheduled_date == today and t.status != "archived"
    ]
    top3 = [t for t in today_tasks if t.is_frog or t.priority_tier in ("frog", "core")]
    rollover = detect_rollover_items(all_tasks, today)
    blocks = repo.list_blocks(local_date=today)
    commitments = [
        c
        for c in repo.list_commitments()
        if c.status == "pending" and (c.due_date is None or c.due_date <= today)
    ]
    focus = repo.get_active_focus()
    distractions = repo.list_distractions(focus.id if focus else None)
    habits = repo.list_habits()
    habit_logs = [h for h in repo.list_habit_logs() if h.local_date == today]
    checkin = repo.get_checkin(today)
    sleep_eval = evaluate_sleep(
        settings.bedtime_hhmm, settings.wake_hhmm, settings.sleep_target_min
    )
    creator_cap = compute_creator_capacity(
        blocks,
        ceiling_min=settings.creator_ceiling_min,
        heavy_workday=settings.heavy_workday_mode,
    )
    friction = compute_friction_radar(all_tasks)

    return {
        "local_date": today,
        "settings": settings.model_dump(),
        "sleep": sleep_eval.model_dump(),
        "creator_capacity": creator_cap,
        "checkin": checkin.model_dump(),
        "top3": [t.model_dump() for t in top3],
        "tasks": [t.model_dump() for t in today_tasks],
        "backlog": [
            t.model_dump()
            for t in all_tasks
            if t.scheduled_date is None and t.status not in ("done", "archived")
        ],
        "rollover": [r.model_dump() for r in rollover],
        "blocks": [b.model_dump() for b in blocks],
        "commitments": [c.model_dump() for c in commitments],
        "focus": focus.model_dump() if focus else None,
        "distractions": [d.model_dump() for d in distractions],
        "habits": [h.model_dump() for h in habits],
        "habit_logs_today": [hl.model_dump() for hl in habit_logs],
        "friction": [f.model_dump() for f in friction],
    }


# ── Tasks ────────────────────────────────────────────────────────────────────


@daypilot_router.get("/tasks")
def list_tasks(
    request: Request,
    pillar: str | None = None,
    scheduled_date: str | None = None,
    status: str | None = None,
) -> dict[str, Any]:
    check_ultron_request(request)
    tasks = get_daypilot_repo().list_tasks(
        pillar=pillar, scheduled_date=scheduled_date, status=status
    )
    return {"tasks": [t.model_dump() for t in tasks]}


@daypilot_router.post("/tasks")
def create_task(req: TaskCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        task = get_daypilot_repo().create_task(req)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"task": task.model_dump()}


@daypilot_router.patch("/tasks/{task_id}")
def update_task(task_id: str, req: TaskUpdate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        task = get_daypilot_repo().update_task(task_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"task": task.model_dump()}


@daypilot_router.delete("/tasks/{task_id}")
def delete_task(task_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    deleted = get_daypilot_repo().delete_task(task_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Task not found")
    return {"deleted": True, "id": task_id}


# ── Time Blocks ──────────────────────────────────────────────────────────────


@daypilot_router.get("/blocks")
def list_blocks(request: Request, local_date: str | None = None) -> dict[str, Any]:
    check_ultron_request(request)
    blocks = get_daypilot_repo().list_blocks(local_date=local_date)
    return {"blocks": [b.model_dump() for b in blocks]}


@daypilot_router.post("/blocks")
def create_block(req: TimeBlockCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        blk = get_daypilot_repo().create_block(req)
    except OverlapError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "overlap",
                "message": exc.conflict.message,
                "conflicting_block": exc.conflict.conflicting_block.model_dump(),
                "suggestions": [s.model_dump() for s in exc.conflict.suggestions],
            },
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"block": blk.model_dump()}


@daypilot_router.patch("/blocks/{block_id}")
def update_block(
    block_id: str, patch: TimeBlockUpdate, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        blk = get_daypilot_repo().update_block(block_id, patch)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except OverlapError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "overlap",
                "message": exc.conflict.message,
                "conflicting_block": exc.conflict.conflicting_block.model_dump(),
                "suggestions": [s.model_dump() for s in exc.conflict.suggestions],
            },
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"block": blk.model_dump()}


@daypilot_router.delete("/blocks/{block_id}")
def delete_block(block_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    deleted = get_daypilot_repo().delete_block(block_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Time block not found")
    return {"deleted": True, "id": block_id}


# ── Interactive Calendar (Range, Blueprints, Clone, .ics Export/Import) ──────


class _IcsImportRequest(BaseModel):
    ics_content: str


@daypilot_router.get("/calendar")
def get_calendar_range(
    request: Request,
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    today = local_today_str(settings.timezone)
    s_date = start_date or today
    e_date = end_date or (date.fromisoformat(s_date) + timedelta(days=6)).isoformat()
    try:
        blocks = repo.list_blocks_range(s_date, e_date)
        return build_calendar_range(
            start_date=s_date,
            end_date=e_date,
            blocks=blocks,
            tasks=repo.list_tasks(),
            commitments=repo.list_commitments(),
            videos=repo.list_videos(),
            goals=repo.list_goals(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@daypilot_router.post("/calendar/apply-template")
def apply_calendar_template(
    req: ApplyTemplateRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    tpl = (
        settings.weekend_timetable
        if req.template == "weekend"
        else settings.timetable
    )
    end_date = (
        date.fromisoformat(req.start_date) + timedelta(days=req.days - 1)
    ).isoformat()
    existing_all = repo.list_blocks_range(req.start_date, end_date)
    existing_by_date: dict[str, list[Any]] = {}
    for blk in existing_all:
        existing_by_date.setdefault(blk.local_date, []).append(blk)

    to_create, skipped = materialize_template_blocks(
        template_blocks=tpl,
        start_date=req.start_date,
        days=req.days,
        existing_by_date=existing_by_date,
    )
    created: list[dict[str, Any]] = []
    for cand in to_create:
        try:
            created.append(repo.create_block(cand).model_dump())
        except OverlapError as exc:
            skipped.append(f"{cand.local_date} '{cand.title}' ({exc.conflict.message})")
    return {
        "template": req.template,
        "created": created,
        "skipped_conflicts": skipped,
    }


@daypilot_router.post("/calendar/clone-yesterday")
def clone_yesterday_blocks(
    req: CloneYesterdayRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    repo = get_daypilot_repo()
    target = date.fromisoformat(req.target_date)
    yesterday_str = (target - timedelta(days=1)).isoformat()
    yesterday_blocks = repo.list_blocks(local_date=yesterday_str)
    existing_target = repo.list_blocks(local_date=req.target_date)
    done_task_ids = {t.id for t in repo.list_tasks() if t.status == "done"}

    to_create, skipped = select_clone_yesterday_blocks(
        yesterday_blocks=yesterday_blocks,
        target_date=req.target_date,
        existing_target_blocks=existing_target,
        done_task_ids=done_task_ids,
        include_protected=req.include_protected,
    )
    created: list[dict[str, Any]] = []
    for cand in to_create:
        try:
            created.append(repo.create_block(cand).model_dump())
        except OverlapError as exc:
            skipped.append(f"'{cand.title}' ({exc.conflict.message})")
    return {
        "source_date": yesterday_str,
        "target_date": req.target_date,
        "created": created,
        "skipped": skipped,
    }


@daypilot_router.get("/calendar/export.ics")
def export_calendar_ics(
    request: Request,
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    include_office: bool = Query(default=False),
) -> Response:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    today = local_today_str(settings.timezone)
    s_date = start_date or today
    e_date = end_date or (date.fromisoformat(s_date) + timedelta(days=30)).isoformat()
    blocks = repo.list_blocks_range(s_date, e_date)
    ics_text = export_blocks_to_ics(
        blocks, tz_name=settings.timezone, include_office=include_office
    )
    filename = f"daypilot-{s_date}-to-{e_date}.ics"
    return Response(
        content=ics_text,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@daypilot_router.post("/calendar/import-ics")
def import_calendar_ics(req: _IcsImportRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    raw_bytes = req.ics_content.encode("utf-8")
    if len(raw_bytes) > MAX_ICS_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"ICS payload exceeds max size of {MAX_ICS_BYTES} bytes (1 MB).",
        )
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    candidates = parse_ics_events(req.ics_content, default_tz=settings.timezone)
    imported: list[dict[str, Any]] = []
    updated: list[dict[str, Any]] = []
    skipped: list[str] = []

    for cand in candidates:
        if cand.ics_uid:
            existing = repo.find_block_by_ics_uid(cand.ics_uid)
            if existing is not None:
                try:
                    upd = repo.update_block(
                        existing.id,
                        TimeBlockUpdate(
                            local_date=cand.local_date,
                            start_min=cand.start_min,
                            end_min=cand.end_min,
                            category=cand.category,
                            title=cand.title,
                        ),
                    )
                    updated.append(upd.model_dump())
                except OverlapError as exc:
                    skipped.append(f"{cand.title} ({exc.conflict.message})")
                continue
        try:
            imported.append(repo.create_block(cand).model_dump())
        except OverlapError as exc:
            skipped.append(f"{cand.title} ({exc.conflict.message})")
    return {
        "imported_count": len(imported),
        "updated_count": len(updated),
        "skipped": skipped,
        "imported": imported,
        "updated": updated,
    }


# ── Focus Timer & Distractions ───────────────────────────────────────────────


@daypilot_router.get("/focus")
def get_focus(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    sess = repo.get_active_focus()
    return {
        "focus": sess.model_dump() if sess else None,
        "distractions": [
            d.model_dump() for d in repo.list_distractions(sess.id if sess else None)
        ],
    }


@daypilot_router.post("/focus/start")
def start_focus(req: FocusStartRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    sess = get_daypilot_repo().start_focus(req)
    return {"focus": sess.model_dump()}


@daypilot_router.post("/focus/action")
def action_focus(req: FocusActionRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    sess = get_daypilot_repo().update_focus(req)
    if sess is None:
        raise HTTPException(status_code=404, detail="No active focus session")
    return {"focus": sess.model_dump()}


@daypilot_router.post("/focus/distractions")
def add_distraction(req: DistractionCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    dist = get_daypilot_repo().add_distraction(req)
    return {"distraction": dist.model_dump()}


@daypilot_router.post("/focus/distractions/{distraction_id}/promote")
def promote_distraction(
    distraction_id: str,
    request: Request,
    pillar: str = Query(default="life"),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    today = local_today_str(repo.get_settings().timezone)
    try:
        task = repo.promote_distraction_to_task(
            distraction_id, pillar=pillar, scheduled_date=today
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"task": task.model_dump()}


# ── YouTube Dual-Channel Studio ──────────────────────────────────────────────


@daypilot_router.get("/youtube")
def get_youtube(request: Request, channel_id: str | None = None) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    return {
        "channels": [c.model_dump() for c in repo.list_channels()],
        "projects": [v.model_dump() for v in repo.list_videos(channel_id=channel_id)],
    }


@daypilot_router.post("/youtube")
def create_youtube_project(req: VideoProjectCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        vid = get_daypilot_repo().create_video(req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except WipLimitError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "wip_limit",
                "message": str(exc),
                "active_count": exc.active_count,
                "wip_limit": exc.wip_limit,
            },
        ) from exc
    return {"project": vid.model_dump()}


@daypilot_router.patch("/youtube/channels/{channel_id}")
def update_youtube_channel(
    channel_id: str, req: ChannelUpdate, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        ch = get_daypilot_repo().update_channel(channel_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"channel": ch.model_dump()}


@daypilot_router.patch("/youtube/{project_id}")
def update_youtube_project(
    project_id: str, req: VideoProjectUpdate, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        vid = get_daypilot_repo().update_video(project_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except WipLimitError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "wip_limit",
                "message": str(exc),
                "active_count": exc.active_count,
                "wip_limit": exc.wip_limit,
            },
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"project": vid.model_dump()}


@daypilot_router.delete("/youtube/{project_id}")
def delete_youtube_project(project_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    if not get_daypilot_repo().delete_video(project_id):
        raise HTTPException(status_code=404, detail="Video project not found")
    return {"deleted": True, "id": project_id}


@daypilot_router.post("/youtube/{project_id}/push-step")
def push_youtube_micro_step(project_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    vids = repo.list_videos()
    proj = next((v for v in vids if v.id == project_id), None)
    if proj is None:
        raise HTTPException(status_code=404, detail="Video project not found")
    channels = repo.list_channels()
    ch = next(c for c in channels if c.id == proj.channel_id)
    today = local_today_str(repo.get_settings().timezone)
    spec = next_micro_step_for_video(proj, ch)
    task = repo.create_task(TaskCreate(scheduled_date=today, **spec))
    return {"task": task.model_dump()}


# ── Commitments & Goals ──────────────────────────────────────────────────────


@daypilot_router.get("/commitments")
def list_commitments(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    return {
        "commitments": [c.model_dump() for c in get_daypilot_repo().list_commitments()]
    }


@daypilot_router.post("/commitments")
def create_commitment(req: CommitmentCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    c = get_daypilot_repo().create_commitment(req)
    return {"commitment": c.model_dump()}


@daypilot_router.patch("/commitments/{commitment_id}")
def update_commitment(
    commitment_id: str, req: CommitmentUpdate, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        c = get_daypilot_repo().update_commitment(commitment_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"commitment": c.model_dump()}


@daypilot_router.get("/goals")
def list_goals(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    return {
        "goals": [g.model_dump() for g in repo.list_goals()],
        "learning": [li.model_dump() for li in repo.list_learning()],
    }


@daypilot_router.post("/goals")
def create_goal(req: GoalCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    g = get_daypilot_repo().create_goal(req)
    return {"goal": g.model_dump()}


@daypilot_router.patch("/goals/milestones/{milestone_id}")
def toggle_milestone(
    milestone_id: str, req: _MilestoneToggleRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        ms = get_daypilot_repo().toggle_milestone(milestone_id, req.done)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"milestone": ms.model_dump()}


@daypilot_router.patch("/goals/{goal_id}")
def update_goal(goal_id: str, req: GoalUpdate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        g = get_daypilot_repo().update_goal(goal_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"goal": g.model_dump()}


@daypilot_router.delete("/goals/{goal_id}")
def delete_goal(goal_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    if not get_daypilot_repo().delete_goal(goal_id):
        raise HTTPException(status_code=404, detail="Goal not found")
    return {"deleted": True, "id": goal_id}


@daypilot_router.post("/learning")
def create_learning(req: LearningItemCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    item = get_daypilot_repo().create_learning(req)
    return {"learning": item.model_dump()}


@daypilot_router.patch("/learning/{item_id}")
def update_learning(
    item_id: str, req: LearningItemUpdate, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        item = get_daypilot_repo().update_learning(item_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"learning": item.model_dump()}


@daypilot_router.delete("/learning/{item_id}")
def delete_learning(item_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    if not get_daypilot_repo().delete_learning(item_id):
        raise HTTPException(status_code=404, detail="Learning item not found")
    return {"deleted": True, "id": item_id}


# ── Habits, Energy & Check-ins ───────────────────────────────────────────────


@daypilot_router.get("/habits")
def list_habits(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    return {
        "habits": [h.model_dump() for h in repo.list_habits()],
        "logs": [hl.model_dump() for hl in repo.list_habit_logs()],
    }


@daypilot_router.post("/habits")
def create_habit(req: HabitCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    return {"habit": get_daypilot_repo().create_habit(req).model_dump()}


@daypilot_router.delete("/habits/{habit_id}")
def delete_habit(habit_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    deleted = get_daypilot_repo().delete_habit(habit_id)
    return {"deleted": deleted, "habit_id": habit_id}


@daypilot_router.post("/habits/log")
def log_habit(req: HabitLogCreate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    return {"log": get_daypilot_repo().log_habit(req).model_dump()}


@daypilot_router.delete("/habits/{habit_id}/log")
def delete_habit_log(
    habit_id: str,
    request: Request,
    local_date: str = Query(..., min_length=10, max_length=10),
) -> dict[str, Any]:
    check_ultron_request(request)
    deleted = get_daypilot_repo().delete_habit_log(habit_id, local_date)
    return {"deleted": deleted, "habit_id": habit_id, "local_date": local_date}


@daypilot_router.get("/habits/week")
def get_habits_week(
    request: Request,
    date_str: str | None = Query(default=None, alias="date"),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    ref_iso = date_str or local_today_str(settings.timezone)
    try:
        ref = date.fromisoformat(ref_iso)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid date format") from exc
    week_start = ref - timedelta(days=ref.weekday())
    dates = [(week_start + timedelta(days=i)).isoformat() for i in range(7)]
    week_end = dates[-1]
    habits = repo.list_habits()
    logs = repo.list_habit_logs_range(dates[0], week_end)
    log_map: dict[str, dict[str, str]] = {}
    for lg in logs:
        log_map.setdefault(lg.habit_id, {})[lg.local_date] = lg.status
    return {
        "week_start": dates[0],
        "week_end": week_end,
        "dates": dates,
        "habits": [h.model_dump() for h in habits],
        "logs": log_map,
    }


@daypilot_router.patch("/wellness")
def update_wellness(req: WellnessUpdate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    checkin = get_daypilot_repo().update_wellness(req)
    return {"checkin": checkin.model_dump()}


@daypilot_router.post("/energy")
def upsert_energy(req: EnergyLog, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    return {"energy": get_daypilot_repo().upsert_energy_log(req).model_dump()}


@daypilot_router.get("/sleep/week")
def get_sleep_week(
    request: Request,
    date_str: str | None = Query(default=None, alias="date"),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    ref_iso = date_str or local_today_str(settings.timezone)
    try:
        ref_day = date.fromisoformat(ref_iso)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid date format") from exc
    mon = ref_day - timedelta(days=ref_day.weekday())
    dates = [(mon + timedelta(days=i)).isoformat() for i in range(7)]
    date_set = set(dates)
    logs: dict[str, int] = {}
    for entry in repo.list_energy_logs():
        if entry.local_date in date_set and entry.sleep_min_actual is not None:
            logs[entry.local_date] = int(entry.sleep_min_actual)
    return {
        "week_start": dates[0],
        "week_end": dates[-1],
        "dates": dates,
        "logs": logs,
        "target_min": settings.sleep_target_min,
    }


@daypilot_router.get("/checkins")
def list_checkins(
    request: Request,
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
) -> dict[str, Any]:
    check_ultron_request(request)
    rows = get_daypilot_repo().list_checkins()
    if start_date:
        rows = [c for c in rows if c.local_date >= start_date]
    if end_date:
        rows = [c for c in rows if c.local_date <= end_date]
    return {"checkins": [c.model_dump() for c in rows]}


@daypilot_router.post("/checkins")
def upsert_checkin(req: DailyCheckin, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    return {"checkin": get_daypilot_repo().upsert_checkin(req).model_dump()}


# ── Insights (5 Honest Separate Indicators) ──────────────────────────────────


@daypilot_router.get("/insights")
def get_insights(
    request: Request,
    days: int = Query(default=28, ge=7, le=90),
    exclude_career: bool = Query(default=False),
) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    settings = repo.get_settings()
    today_str = local_today_str(settings.timezone)
    today_dt = date.fromisoformat(today_str)
    from_str = (today_dt - timedelta(days=days - 1)).isoformat()

    tasks = repo.list_tasks()
    blocks = repo.list_blocks()
    focus_sessions = repo.list_focus_sessions()
    habits = repo.list_habits()
    habit_logs = repo.list_habit_logs()
    energy_logs = repo.list_energy_logs()

    indicators = compute_indicators(
        tasks=tasks,
        blocks=blocks,
        focus_sessions=focus_sessions,
        habits=habits,
        habit_logs=habit_logs,
        energy_logs=energy_logs,
        date_from=from_str,
        date_to=today_str,
        tz_name=settings.timezone,
        exclude_career=exclude_career,
    )
    friction_tasks = (
        [t for t in tasks if t.pillar != "office" and not t.career_restricted]
        if exclude_career
        else tasks
    )
    friction = compute_friction_radar(friction_tasks)
    series = [
        e.model_dump() for e in energy_logs if from_str <= e.local_date <= today_str
    ]
    return {
        "date_from": from_str,
        "date_to": today_str,
        "exclude_career": exclude_career,
        "indicators": [m.model_dump() for m in indicators],
        "friction": [f.model_dump() for f in friction],
        "energy_series": series,
    }


# ── Coach & Pending Actions (Idempotent Apply / Dismiss) ─────────────────────


@daypilot_router.get("/coach/history")
def get_coach_history(
    request: Request, limit: int = Query(default=40, ge=1, le=200)
) -> dict[str, Any]:
    check_ultron_request(request)
    msgs = get_daypilot_repo().list_chat_messages(limit=limit)
    return {"messages": [m.model_dump() for m in msgs]}


@daypilot_router.delete("/coach/history")
def clear_coach_history(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    removed = get_daypilot_repo().clear_chat_messages()
    return {"cleared": removed}


@daypilot_router.post("/coach")
def coach_endpoint(req: _CoachRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    return run_llm_daypilot_coach(
        get_daypilot_repo(),
        prompt=req.prompt,
        playbook=req.playbook,
        persona=req.persona,
    )


@daypilot_router.post("/actions/apply")
def apply_action(req: _ApplyActionRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        applied = get_daypilot_repo().apply_pending_action(req.action_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, OverlapError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"action": applied.model_dump()}


@daypilot_router.post("/actions/apply-plan")
def apply_day_plan_endpoint(
    req: ApplyPlanRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        return get_daypilot_repo().apply_day_plan(
            req.action_id,
            selected_block_indices=req.selected_block_indices,
            selected_task_indices=req.selected_task_indices,
            selected_update_indices=req.selected_update_indices,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except OverlapError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "overlap",
                "message": exc.conflict.message,
                "conflicting_block": exc.conflict.conflicting_block.model_dump(),
                "suggestions": [s.model_dump() for s in exc.conflict.suggestions],
            },
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@daypilot_router.post("/actions/{action_id}/dismiss")
def dismiss_action(action_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    try:
        dismissed = get_daypilot_repo().dismiss_pending_action(action_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"action": dismissed.model_dump()}


# ── Settings & Removable Demo Data ───────────────────────────────────────────


@daypilot_router.get("/settings")
def get_settings(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    settings = get_daypilot_repo().get_settings()
    return {
        "settings": settings.model_dump(),
        "sleep": evaluate_sleep(
            settings.bedtime_hhmm, settings.wake_hhmm, settings.sleep_target_min
        ).model_dump(),
    }


@daypilot_router.patch("/settings")
def patch_settings(req: DayPilotSettingsUpdate, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    settings = get_daypilot_repo().update_settings(req)
    return {
        "settings": settings.model_dump(),
        "sleep": evaluate_sleep(
            settings.bedtime_hhmm, settings.wake_hhmm, settings.sleep_target_min
        ).model_dump(),
    }


@daypilot_router.post("/demo")
def toggle_demo(req: _DemoToggleRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    repo = get_daypilot_repo()
    if req.enabled:
        counts = repo.seed_demo_data()
        return {"enabled": True, "seeded": counts}
    deleted = repo.clear_demo_data()
    return {"enabled": False, "deleted": deleted}


# ── Reminders (Quiet-Hours Filtered & Idempotent) ────────────────────────────


@daypilot_router.get("/reminders")
def list_reminders_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    return {
        "reminders": [r.model_dump() for r in get_daypilot_repo().list_reminders()]
    }


@daypilot_router.get("/reminders/due")
def get_due_reminders(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    due, quiet = dispatch_due_jobs(get_daypilot_repo())
    return {"reminders": [r.model_dump() for r in due], "quiet_hours": quiet}


@daypilot_router.post("/reminders/{reminder_id}/ack")
def ack_reminder_route(reminder_id: str, request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    try:
        rem = ack_reminder(get_daypilot_repo(), reminder_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"reminder": rem.model_dump()}


# ── Backups, Restore Verification & Portable Exports ─────────────────────────


@daypilot_router.get("/backup/logs")
def get_backup_logs(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    return {"backups": [b.model_dump() for b in get_daypilot_repo().list_backup_logs()]}


@daypilot_router.post("/backup/run")
def run_backup_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    log = run_sqlite_backup(get_daypilot_repo())
    return {"backup": log.model_dump()}


@daypilot_router.post("/backup/verify")
def verify_backup_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    logs = repo.list_backup_logs()
    if not logs:
        log = run_sqlite_backup(repo)
        b_path = Path(log.backup_path)
    else:
        b_path = Path(logs[0].backup_path)
    try:
        ok, counts = verify_restore_backup(b_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"verified": ok, "row_counts": counts, "backup_path": str(b_path)}


@daypilot_router.post("/backup/restore")
def restore_backup_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    repo = get_daypilot_repo()
    logs = repo.list_backup_logs()
    if not logs:
        raise HTTPException(status_code=404, detail="No backup snapshots available")
    b_path = Path(logs[0].backup_path)
    try:
        counts = restore_backup_into_repo(repo, b_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"restored": True, "row_counts": counts, "backup_path": str(b_path)}


@daypilot_router.post("/backup/export")
def export_backup_route(req: _ExportRequest, request: Request) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    try:
        filename, content = export_snapshot(
            get_daypilot_repo(), fmt=req.format, passphrase=req.passphrase
        )
    except RuntimeError as exc:
        if str(exc) == "cryptography_missing":
            raise HTTPException(
                status_code=501,
                detail=(
                    "Encrypted AES-256-GCM export requires the optional cryptography "
                    "package (pip install 'open-ultron[security-signing]'). "
                    "Plaintext JSON and Markdown exports always work offline."
                ),
            ) from exc
        raise
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"format": req.format, "filename": filename, "content": content}


@daypilot_router.post("/undo")
def undo_last_voice_action(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.brain_bridge import apply_last_voice_undo

    return apply_last_voice_undo(repo=get_daypilot_repo())


class _BriefingAckRequest(BaseModel):
    status: str = "spoken"
    snooze_min: int = 15
    kind: str | None = None
    ref_key: str | None = None


@daypilot_router.get("/briefing/due")
def get_due_briefing_route(request: Request) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.briefings import get_due_briefing

    return {"briefing": get_due_briefing(get_daypilot_repo())}


@daypilot_router.post("/briefing/{briefing_id}/ack")
def ack_briefing_route(
    briefing_id: str, req: _BriefingAckRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.briefings import ack_briefing

    try:
        return ack_briefing(
            get_daypilot_repo(),
            briefing_id,
            status=req.status,
            snooze_min=req.snooze_min,
            kind=req.kind,
            ref_key=req.ref_key,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


class _ExternalSyncRequest(BaseModel):
    source: str = "google"
    conflict_policy: str = "external_wins_meetings"
    sync_token: str | None = None
    events: list[dict[str, Any]] = []


@daypilot_router.get("/sync/status")
def external_sync_status_route(
    request: Request, source: str = Query(default="google")
) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.external_sync import get_sync_status

    return get_sync_status(get_daypilot_repo(), source=source)


@daypilot_router.post("/sync/reconcile")
def external_sync_reconcile_route(
    req: _ExternalSyncRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.external_sync import ExternalEvent, reconcile_external_events

    parsed = [ExternalEvent.model_validate(e) for e in req.events]
    return reconcile_external_events(
        get_daypilot_repo(),
        parsed,
        source=req.source,
        conflict_policy=(
            "local_wins"
            if req.conflict_policy == "local_wins"
            else "external_wins_meetings"
        ),
        sync_token=req.sync_token,
    )


class _IcsFeedUrlRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=1000)
    source: str = "google"
    conflict_policy: str = "external_wins_meetings"


class _SyncRunRequest(BaseModel):
    source: str = "google"
    url: str | None = None
    conflict_policy: str = "external_wins_meetings"
    include_office_outbound: bool = False


@daypilot_router.post("/sync/ics-url")
def external_sync_save_ics_url_route(
    req: _IcsFeedUrlRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.external_sync import save_ics_feed_url

    try:
        return save_ics_feed_url(
            req.url,
            repo=get_daypilot_repo(),
            source=req.source,
            conflict_policy=(
                "local_wins"
                if req.conflict_policy == "local_wins"
                else "external_wins_meetings"
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@daypilot_router.post("/sync/run")
def external_sync_run_route(
    req: _SyncRunRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.external_sync import sync_from_ics_url

    try:
        return sync_from_ics_url(
            repo=get_daypilot_repo(),
            source=req.source,
            url=req.url,
            conflict_policy=(
                "local_wins"
                if req.conflict_policy == "local_wins"
                else "external_wins_meetings"
            ),
            include_office_outbound=req.include_office_outbound,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Calendar sync failed: {exc}"
        ) from exc


# ── Plan 18: Debrief, Nudges/Rebalance, YouTube Pipeline, Weekly Review ──


@daypilot_router.get("/debrief/snapshot")
def debrief_snapshot_route(
    request: Request, local_date: str | None = Query(default=None)
) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.evening_debrief import get_debrief_snapshot

    return get_debrief_snapshot(get_daypilot_repo(), local_date=local_date)


@daypilot_router.post("/debrief/complete")
def debrief_complete_route(
    req: dict[str, Any], request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.evening_debrief import (
        EveningDebriefRequest,
        complete_evening_debrief,
    )

    parsed = EveningDebriefRequest.model_validate(req)
    return complete_evening_debrief(parsed, repo=get_daypilot_repo())


@daypilot_router.get("/nudges")
def get_nudges_route(
    request: Request, local_date: str | None = Query(default=None)
) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.rebalance import detect_nudges

    return detect_nudges(get_daypilot_repo(), local_date=local_date)


@daypilot_router.post("/rebalance")
def rebalance_today_route(
    request: Request, local_date: str | None = Query(default=None)
) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.rebalance import propose_rebalance_today

    return propose_rebalance_today(get_daypilot_repo(), local_date=local_date)


@daypilot_router.post("/youtube/ai-pipeline")
def youtube_ai_pipeline_route(
    req: dict[str, Any], request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.youtube_pipeline import (
        YouTubePipelineRequest,
        generate_youtube_pipeline,
    )

    parsed = YouTubePipelineRequest.model_validate(req)
    return generate_youtube_pipeline(parsed, repo=get_daypilot_repo())


@daypilot_router.get("/weekly-review")
def weekly_review_route(
    request: Request, end_date: str | None = Query(default=None)
) -> dict[str, Any]:
    check_ultron_request(request)
    from ultron.daypilot.weekly_review import build_weekly_review

    return build_weekly_review(get_daypilot_repo(), end_date=end_date)


class _CarryoverRequest(BaseModel):
    task_ids: list[str] = Field(..., min_length=1, max_length=20)
    target_date: str | None = None


@daypilot_router.post("/weekly-review/carryover")
def weekly_review_carryover_route(
    req: _CarryoverRequest, request: Request
) -> dict[str, Any]:
    check_ultron_request(request, json_body=True)
    from ultron.daypilot.weekly_review import apply_monday_carryover

    return apply_monday_carryover(
        req.task_ids, repo=get_daypilot_repo(), target_date=req.target_date
    )


@daypilot_router.get("/morning-brief")
def morning_brief_route(request: Request) -> dict[str, Any]:
    """Return a unified spoken & structured DayPilot + Calendar morning brief."""
    check_ultron_request(request)
    from ultron.daypilot.briefings import build_unified_morning_brief

    return build_unified_morning_brief(get_daypilot_repo())
