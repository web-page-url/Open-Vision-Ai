# ruff: noqa: E501
"""Thread-safe SQLite WAL repository & Postgres-ready Protocol for DayPilot.

Stores data in ``get_data_dir() / "daypilot.db"`` by default (never inside the
source repository). Uses short-lived per-operation SQLite connections guarded
by a ``threading.RLock()`` with WAL mode, ``foreign_keys=ON``, and
``busy_timeout=5000``.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator, Protocol

from ultron.core.paths import get_data_dir
from ultron.daypilot import DEFAULT_TZ, DEFAULT_USER_ID, SCHEMA_VERSION
from ultron.daypilot.capacity import enforce_top3_cap, validate_no_overlap
from ultron.daypilot.models import (
    BackupLog,
    Channel,
    ChannelUpdate,
    CoachChatMessage,
    Commitment,
    CommitmentCreate,
    CommitmentUpdate,
    DailyCheckin,
    DayPilotSettings,
    DayPilotSettingsUpdate,
    Distraction,
    DistractionCreate,
    EnergyLog,
    FocusActionRequest,
    FocusSession,
    FocusStartRequest,
    Goal,
    GoalCreate,
    GoalMilestone,
    GoalUpdate,
    Habit,
    HabitCreate,
    HabitLog,
    HabitLogCreate,
    LearningItem,
    LearningItemCreate,
    LearningItemUpdate,
    MicroStep,
    OverlapConflict,
    PendingAction,
    ProposedDayPlan,
    ReminderJob,
    Task,
    TaskCreate,
    TaskUpdate,
    TimeBlock,
    TimeBlockCreate,
    TimeBlockUpdate,
    TimetableTemplateBlock,
    VideoProject,
    VideoProjectCreate,
    VideoProjectUpdate,
    WellnessUpdate,
)
from ultron.daypilot.schedule import (
    DEFAULT_WEEKDAY_TIMETABLE,
    DEFAULT_WEEKEND_TIMETABLE,
    local_today_str,
    utc_now_iso,
)
from ultron.daypilot.sleep import parse_hhmm, sleep_opportunity_minutes
from ultron.daypilot.wip import check_channel_b_qa, check_wip_limit


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


class OverlapError(ValueError):
    def __init__(self, conflict: OverlapConflict) -> None:
        super().__init__(conflict.message)
        self.conflict = conflict


class WipLimitError(ValueError):
    def __init__(self, message: str, active_count: int, wip_limit: int) -> None:
        super().__init__(message)
        self.active_count = active_count
        self.wip_limit = wip_limit


class DayPilotRepo(Protocol):
    """Persistence interface decoupled from SQLite so Postgres can be swapped in."""

    def get_settings(self, user_id: str = DEFAULT_USER_ID) -> DayPilotSettings: ...
    def update_settings(
        self, patch: DayPilotSettingsUpdate, user_id: str = DEFAULT_USER_ID
    ) -> DayPilotSettings: ...
    def list_tasks(
        self,
        *,
        user_id: str = DEFAULT_USER_ID,
        pillar: str | None = None,
        scheduled_date: str | None = None,
        status: str | None = None,
    ) -> list[Task]: ...
    def create_task(
        self, data: TaskCreate, user_id: str = DEFAULT_USER_ID, *, is_demo: bool = False
    ) -> Task: ...
    def update_task(
        self, task_id: str, patch: TaskUpdate, user_id: str = DEFAULT_USER_ID
    ) -> Task: ...
    def delete_task(self, task_id: str, user_id: str = DEFAULT_USER_ID) -> bool: ...
    def list_commitments(self, user_id: str = DEFAULT_USER_ID) -> list[Commitment]: ...
    def create_commitment(
        self,
        data: CommitmentCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> Commitment: ...
    def update_commitment(
        self,
        commitment_id: str,
        patch: CommitmentUpdate,
        user_id: str = DEFAULT_USER_ID,
    ) -> Commitment: ...
    def list_blocks(
        self, local_date: str | None = None, user_id: str = DEFAULT_USER_ID
    ) -> list[TimeBlock]: ...
    def create_block(
        self,
        data: TimeBlockCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> TimeBlock: ...
    def delete_block(self, block_id: str, user_id: str = DEFAULT_USER_ID) -> bool: ...
    def get_active_focus(
        self, user_id: str = DEFAULT_USER_ID
    ) -> FocusSession | None: ...
    def list_focus_sessions(
        self, user_id: str = DEFAULT_USER_ID
    ) -> list[FocusSession]: ...
    def start_focus(
        self, req: FocusStartRequest, user_id: str = DEFAULT_USER_ID
    ) -> FocusSession: ...
    def update_focus(
        self, req: FocusActionRequest, user_id: str = DEFAULT_USER_ID
    ) -> FocusSession | None: ...
    def list_distractions(self, session_id: str | None = None) -> list[Distraction]: ...
    def add_distraction(self, req: DistractionCreate) -> Distraction: ...
    def list_channels(self) -> list[Channel]: ...
    def update_channel(self, channel_id: str, patch: ChannelUpdate) -> Channel: ...
    def list_videos(
        self, channel_id: str | None = None, user_id: str = DEFAULT_USER_ID
    ) -> list[VideoProject]: ...
    def create_video(
        self,
        data: VideoProjectCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> VideoProject: ...
    def update_video(
        self, project_id: str, patch: VideoProjectUpdate, user_id: str = DEFAULT_USER_ID
    ) -> VideoProject: ...
    def list_goals(self, user_id: str = DEFAULT_USER_ID) -> list[Goal]: ...
    def create_goal(
        self, data: GoalCreate, user_id: str = DEFAULT_USER_ID, *, is_demo: bool = False
    ) -> Goal: ...
    def toggle_milestone(self, milestone_id: str, done: bool) -> GoalMilestone: ...
    def list_learning(self, user_id: str = DEFAULT_USER_ID) -> list[LearningItem]: ...
    def create_learning(
        self,
        data: LearningItemCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> LearningItem: ...
    def list_habits(self, user_id: str = DEFAULT_USER_ID) -> list[Habit]: ...
    def create_habit(
        self,
        data: HabitCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> Habit: ...
    def delete_habit(
        self, habit_id: str, user_id: str = DEFAULT_USER_ID
    ) -> bool: ...
    def list_habit_logs(self, user_id: str = DEFAULT_USER_ID) -> list[HabitLog]: ...
    def list_habit_logs_range(
        self, start_date: str, end_date: str, user_id: str = DEFAULT_USER_ID
    ) -> list[HabitLog]: ...
    def log_habit(
        self, data: HabitLogCreate, user_id: str = DEFAULT_USER_ID
    ) -> HabitLog: ...
    def delete_habit_log(
        self, habit_id: str, local_date: str, user_id: str = DEFAULT_USER_ID
    ) -> bool: ...
    def list_energy_logs(self, user_id: str = DEFAULT_USER_ID) -> list[EnergyLog]: ...
    def upsert_energy_log(
        self, data: EnergyLog, user_id: str = DEFAULT_USER_ID
    ) -> EnergyLog: ...
    def get_checkin(
        self, local_date: str, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin: ...
    def upsert_checkin(
        self, data: DailyCheckin, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin: ...
    def update_wellness(
        self, patch: WellnessUpdate, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin: ...
    def create_pending_action(
        self,
        kind: str,
        summary: str,
        payload: dict[str, Any],
        user_id: str = DEFAULT_USER_ID,
    ) -> PendingAction: ...
    def get_pending_action(
        self, action_id: str, user_id: str = DEFAULT_USER_ID
    ) -> PendingAction | None: ...
    def apply_pending_action(
        self, action_id: str, user_id: str = DEFAULT_USER_ID
    ) -> PendingAction: ...
    def seed_demo_data(self, user_id: str = DEFAULT_USER_ID) -> dict[str, int]: ...
    def clear_demo_data(self, user_id: str = DEFAULT_USER_ID) -> dict[str, int]: ...


_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS dp_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_settings (
    user_id TEXT PRIMARY KEY,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    bedtime_hhmm TEXT NOT NULL DEFAULT '22:30',
    wake_hhmm TEXT NOT NULL DEFAULT '06:15',
    sleep_target_min INTEGER NOT NULL DEFAULT 465,
    creator_ceiling_min INTEGER NOT NULL DEFAULT 240,
    quiet_start_hhmm TEXT NOT NULL DEFAULT '22:00',
    quiet_end_hhmm TEXT NOT NULL DEFAULT '06:15',
    ai_mode TEXT NOT NULL DEFAULT 'offline',
    allow_cloud_career_context INTEGER NOT NULL DEFAULT 0,
    chat_retention_days INTEGER NOT NULL DEFAULT 30,
    heavy_workday_mode INTEGER NOT NULL DEFAULT 0,
    office_mode_active INTEGER NOT NULL DEFAULT 0,
    timetable_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS dp_goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    area TEXT NOT NULL,
    title TEXT NOT NULL,
    metric_label TEXT NOT NULL DEFAULT '',
    metric_current REAL NOT NULL DEFAULT 0,
    metric_target REAL NOT NULL DEFAULT 1,
    target_date TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dp_goal_milestones (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES dp_goals(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    due_date TEXT
);

CREATE TABLE IF NOT EXISTS dp_learning_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    notes TEXT NOT NULL DEFAULT '',
    is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dp_channels (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    wip_limit INTEGER NOT NULL DEFAULT 2,
    enforce_text_free_visuals INTEGER NOT NULL DEFAULT 0,
    weekly_short_target INTEGER NOT NULL DEFAULT 2,
    biweekly_long_target INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS dp_video_projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL REFERENCES dp_channels(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    format TEXT NOT NULL DEFAULT 'short',
    stage TEXT NOT NULL DEFAULT 'idea',
    effort INTEGER NOT NULL DEFAULT 3,
    impact INTEGER NOT NULL DEFAULT 4,
    source_url TEXT NOT NULL DEFAULT '',
    validated INTEGER NOT NULL DEFAULT 0,
    text_free_verified INTEGER NOT NULL DEFAULT 0,
    asset_license_notes TEXT NOT NULL DEFAULT '',
    target_publish_date TEXT,
    notes TEXT NOT NULL DEFAULT '',
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    pillar TEXT NOT NULL CHECK(pillar IN ('office', 'youtube', 'life')),
    career_restricted INTEGER NOT NULL DEFAULT 0,
    priority_tier TEXT NOT NULL DEFAULT 'normal',
    is_frog INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'todo',
    energy_required TEXT NOT NULL DEFAULT 'medium',
    estimated_min INTEGER NOT NULL DEFAULT 25,
    actual_min INTEGER NOT NULL DEFAULT 0,
    scheduled_date TEXT,
    due_at TEXT,
    waiting_on TEXT,
    postpone_count INTEGER NOT NULL DEFAULT 0,
    delay_reason TEXT,
    video_project_id TEXT REFERENCES dp_video_projects(id) ON DELETE SET NULL,
    goal_id TEXT REFERENCES dp_goals(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_micro_steps (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES dp_tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    estimated_min INTEGER NOT NULL DEFAULT 15,
    done INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dp_commitments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'family',
    due_date TEXT,
    recurrence_rule TEXT,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_time_blocks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    protected INTEGER NOT NULL DEFAULT 0,
    task_id TEXT REFERENCES dp_tasks(id) ON DELETE SET NULL,
    commitment_id TEXT REFERENCES dp_commitments(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dp_habits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    target_min INTEGER NOT NULL DEFAULT 15,
    grace_days_per_week INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dp_habit_logs (
    id TEXT PRIMARY KEY,
    habit_id TEXT NOT NULL REFERENCES dp_habits(id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    status TEXT NOT NULL,
    UNIQUE(habit_id, local_date)
);

CREATE TABLE IF NOT EXISTS dp_focus_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    task_id TEXT REFERENCES dp_tasks(id) ON DELETE SET NULL,
    label TEXT NOT NULL,
    started_at_utc TEXT NOT NULL,
    paused_at_utc TEXT,
    paused_accumulated_sec INTEGER NOT NULL DEFAULT 0,
    target_sec INTEGER NOT NULL DEFAULT 1500,
    status TEXT NOT NULL DEFAULT 'running'
);

CREATE TABLE IF NOT EXISTS dp_distractions (
    id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES dp_focus_sessions(id) ON DELETE SET NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    promoted_task_id TEXT REFERENCES dp_tasks(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS dp_energy_logs (
    user_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    morning_energy INTEGER,
    evening_energy INTEGER,
    bedtime_hhmm TEXT,
    wake_hhmm TEXT,
    sleep_min_actual INTEGER,
    notes TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(user_id, local_date)
);

CREATE TABLE IF NOT EXISTS dp_daily_checkins (
    user_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    main_outcome TEXT NOT NULL DEFAULT '',
    why TEXT NOT NULL DEFAULT '',
    definition_of_done TEXT NOT NULL DEFAULT '',
    likely_obstacle TEXT NOT NULL DEFAULT '',
    if_then_plan TEXT NOT NULL DEFAULT '',
    office_shutdown_done INTEGER NOT NULL DEFAULT 0,
    evening_review_done INTEGER NOT NULL DEFAULT 0,
    evening_wins TEXT NOT NULL DEFAULT '',
    evening_carry_note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(user_id, local_date)
);

CREATE TABLE IF NOT EXISTS dp_weekly_reviews (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    week_start TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    wins TEXT NOT NULL DEFAULT '',
    adjustments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_chat_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    persona TEXT NOT NULL DEFAULT 'jarvis',
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_pending_actions (
    action_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    result_json TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dp_reminder_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    idempotency_key TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    scheduled_for_utc TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    delivered_at TEXT
);

CREATE TABLE IF NOT EXISTS dp_backup_logs (
    id TEXT PRIMARY KEY,
    backup_path TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
"""


def _compute_focus_elapsed(
    row: sqlite3.Row, now_utc: datetime | None = None
) -> tuple[int, int]:
    now = now_utc or datetime.now(timezone.utc)
    started = datetime.fromisoformat(row["started_at_utc"])
    paused_acc = int(row["paused_accumulated_sec"] or 0)
    target = int(row["target_sec"] or 1500)
    status = row["status"]
    if status == "paused" and row["paused_at_utc"]:
        ref = datetime.fromisoformat(row["paused_at_utc"])
    elif status in ("completed", "cancelled") and row["paused_at_utc"]:
        ref = datetime.fromisoformat(row["paused_at_utc"])
    else:
        ref = now
    elapsed = max(0, int((ref - started).total_seconds()) - paused_acc)
    remaining = max(0, target - elapsed)
    return elapsed, remaining


class SQLiteDayPilotRepo:
    """Thread-safe SQLite WAL implementation of ``DayPilotRepo``."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = (
            Path(db_path) if db_path is not None else get_data_dir() / "daypilot.db"
        )
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_db()

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = sqlite3.connect(str(self.db_path), timeout=5.0)
            conn.row_factory = sqlite3.Row
            try:
                conn.execute("PRAGMA foreign_keys=ON;")
                conn.execute("PRAGMA busy_timeout=5000;")
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def _init_db(self) -> None:
        with self._conn() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.executescript(_SCHEMA_SQL)
            # Forward migrations for SCHEMA_VERSION = 2 (idempotent via PRAGMA table_info)
            settings_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(dp_settings)").fetchall()
            }
            if "weekend_timetable_json" not in settings_cols:
                conn.execute(
                    "ALTER TABLE dp_settings ADD COLUMN weekend_timetable_json TEXT NOT NULL DEFAULT '[]'"
                )
            if "display_name" not in settings_cols:
                conn.execute(
                    "ALTER TABLE dp_settings ADD COLUMN display_name TEXT NOT NULL DEFAULT ''"
                )
            if "show_scenic_backdrop" not in settings_cols:
                conn.execute(
                    "ALTER TABLE dp_settings ADD COLUMN show_scenic_backdrop INTEGER NOT NULL DEFAULT 1"
                )
            checkin_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(dp_daily_checkins)").fetchall()
            }
            if "hydration_glasses" not in checkin_cols:
                conn.execute(
                    "ALTER TABLE dp_daily_checkins ADD COLUMN hydration_glasses INTEGER NOT NULL DEFAULT 0"
                )
            if "mood" not in checkin_cols:
                conn.execute(
                    "ALTER TABLE dp_daily_checkins ADD COLUMN mood TEXT DEFAULT NULL"
                )
            goal_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(dp_goals)").fetchall()
            }
            if "cover_image" not in goal_cols:
                conn.execute(
                    "ALTER TABLE dp_goals ADD COLUMN cover_image TEXT DEFAULT NULL"
                )
            block_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(dp_time_blocks)").fetchall()
            }
            if "ics_uid" not in block_cols:
                conn.execute("ALTER TABLE dp_time_blocks ADD COLUMN ics_uid TEXT")
            if "completed" not in block_cols:
                conn.execute(
                    "ALTER TABLE dp_time_blocks ADD COLUMN completed INTEGER NOT NULL DEFAULT 0"
                )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_dp_blocks_user_ics_uid "
                "ON dp_time_blocks(user_id, ics_uid) WHERE ics_uid IS NOT NULL"
            )
            conn.execute(
                "INSERT OR REPLACE INTO dp_meta(key, value) VALUES('schema_version', ?)",
                (str(SCHEMA_VERSION),),
            )
            # Seed default settings row for local-owner if absent
            conn.execute(
                """
                INSERT OR IGNORE INTO dp_settings(
                    user_id, timezone, bedtime_hhmm, wake_hhmm, sleep_target_min,
                    creator_ceiling_min, quiet_start_hhmm, quiet_end_hhmm, ai_mode,
                    allow_cloud_career_context, chat_retention_days, heavy_workday_mode,
                    office_mode_active, timetable_json, weekend_timetable_json
                ) VALUES (?, ?, '22:30', '06:15', 465, 240, '22:00', '06:15', 'offline', 0, 30, 0, 0, ?, ?)
                """,
                (
                    DEFAULT_USER_ID,
                    DEFAULT_TZ,
                    json.dumps(DEFAULT_WEEKDAY_TIMETABLE),
                    json.dumps(DEFAULT_WEEKEND_TIMETABLE),
                ),
            )
            # Backfill weekend_timetable_json on existing rows if still empty
            conn.execute(
                "UPDATE dp_settings SET weekend_timetable_json = ? "
                "WHERE weekend_timetable_json IS NULL OR weekend_timetable_json IN ('', '[]')",
                (json.dumps(DEFAULT_WEEKEND_TIMETABLE),),
            )
            # Seed Channel A (AI & Tech) and Channel B (Entertainment)
            conn.execute(
                """
                INSERT OR IGNORE INTO dp_channels(
                    id, slug, name, description, wip_limit, enforce_text_free_visuals,
                    weekly_short_target, biweekly_long_target
                ) VALUES
                ('ch_ai_tech', 'ai_tech', 'Channel A — AI & Technology',
                 'AI news, LLMs, local/open-source models, agentic AI, tutorials & demos.',
                 2, 0, 3, 1),
                ('ch_entertainment', 'entertainment', 'Channel B — Entertainment & Cinematic',
                 'Original superhero stories, cinematic episodes, comedy & recurring characters.',
                 2, 1, 2, 1)
                """
            )

    # ── Settings ─────────────────────────────────────────────────────────────

    def get_settings(self, user_id: str = DEFAULT_USER_ID) -> DayPilotSettings:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM dp_settings WHERE user_id = ?", (user_id,)
            ).fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO dp_settings(user_id, timetable_json) VALUES (?, ?)",
                    (user_id, json.dumps(DEFAULT_WEEKDAY_TIMETABLE)),
                )
                row = conn.execute(
                    "SELECT * FROM dp_settings WHERE user_id = ?", (user_id,)
                ).fetchone()
        raw_tt = json.loads(row["timetable_json"] or "[]")
        raw_wknd = json.loads(row["weekend_timetable_json"] or "[]")
        if not raw_wknd:
            raw_wknd = DEFAULT_WEEKEND_TIMETABLE
        return DayPilotSettings(
            user_id=row["user_id"],
            timezone=row["timezone"],
            bedtime_hhmm=row["bedtime_hhmm"],
            wake_hhmm=row["wake_hhmm"],
            sleep_target_min=row["sleep_target_min"],
            creator_ceiling_min=row["creator_ceiling_min"],
            quiet_start_hhmm=row["quiet_start_hhmm"],
            quiet_end_hhmm=row["quiet_end_hhmm"],
            ai_mode=row["ai_mode"],
            allow_cloud_career_context=bool(row["allow_cloud_career_context"]),
            chat_retention_days=row["chat_retention_days"],
            heavy_workday_mode=bool(row["heavy_workday_mode"]),
            office_mode_active=bool(row["office_mode_active"]),
            display_name=row["display_name"] if "display_name" in row.keys() else "",
            show_scenic_backdrop=(
                bool(row["show_scenic_backdrop"])
                if "show_scenic_backdrop" in row.keys()
                else True
            ),
            timetable=[TimetableTemplateBlock(**b) for b in raw_tt],
            weekend_timetable=[TimetableTemplateBlock(**b) for b in raw_wknd],
        )

    def update_settings(
        self, patch: DayPilotSettingsUpdate, user_id: str = DEFAULT_USER_ID
    ) -> DayPilotSettings:
        current = self.get_settings(user_id)
        updated = current.model_copy(update=patch.model_dump(exclude_none=True))
        with self._conn() as conn:
            conn.execute(
                """
                UPDATE dp_settings SET
                    timezone=?, bedtime_hhmm=?, wake_hhmm=?, sleep_target_min=?,
                    creator_ceiling_min=?, quiet_start_hhmm=?, quiet_end_hhmm=?,
                    ai_mode=?, allow_cloud_career_context=?, chat_retention_days=?,
                    heavy_workday_mode=?, office_mode_active=?, display_name=?,
                    show_scenic_backdrop=?, timetable_json=?,
                    weekend_timetable_json=?
                WHERE user_id=?
                """,
                (
                    updated.timezone,
                    updated.bedtime_hhmm,
                    updated.wake_hhmm,
                    updated.sleep_target_min,
                    updated.creator_ceiling_min,
                    updated.quiet_start_hhmm,
                    updated.quiet_end_hhmm,
                    updated.ai_mode,
                    int(updated.allow_cloud_career_context),
                    updated.chat_retention_days,
                    int(updated.heavy_workday_mode),
                    int(updated.office_mode_active),
                    updated.display_name.strip(),
                    int(updated.show_scenic_backdrop),
                    json.dumps([b.model_dump() for b in updated.timetable]),
                    json.dumps([b.model_dump() for b in updated.weekend_timetable]),
                    user_id,
                ),
            )
        return updated

    # ── Tasks ────────────────────────────────────────────────────────────────

    def _row_to_task(self, conn: sqlite3.Connection, row: sqlite3.Row) -> Task:
        steps = conn.execute(
            "SELECT * FROM dp_micro_steps WHERE task_id = ? ORDER BY sort_order ASC",
            (row["id"],),
        ).fetchall()
        return Task(
            id=row["id"],
            user_id=row["user_id"],
            title=row["title"],
            notes=row["notes"],
            pillar=row["pillar"],
            career_restricted=bool(row["career_restricted"]),
            priority_tier=row["priority_tier"],
            is_frog=bool(row["is_frog"]),
            status=row["status"],
            energy_required=row["energy_required"],
            estimated_min=row["estimated_min"],
            actual_min=row["actual_min"],
            scheduled_date=row["scheduled_date"],
            due_at=row["due_at"],
            waiting_on=row["waiting_on"],
            postpone_count=row["postpone_count"],
            delay_reason=row["delay_reason"],
            video_project_id=row["video_project_id"],
            goal_id=row["goal_id"],
            is_demo=bool(row["is_demo"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            micro_steps=[
                MicroStep(
                    id=s["id"],
                    task_id=s["task_id"],
                    title=s["title"],
                    estimated_min=s["estimated_min"],
                    done=bool(s["done"]),
                    sort_order=s["sort_order"],
                )
                for s in steps
            ],
        )

    def list_tasks(
        self,
        *,
        user_id: str = DEFAULT_USER_ID,
        pillar: str | None = None,
        scheduled_date: str | None = None,
        status: str | None = None,
    ) -> list[Task]:
        clauses = ["user_id = ?"]
        params: list[Any] = [user_id]
        if pillar:
            clauses.append("pillar = ?")
            params.append(pillar)
        if scheduled_date:
            clauses.append("scheduled_date = ?")
            params.append(scheduled_date)
        if status:
            clauses.append("status = ?")
            params.append(status)
        sql = f"SELECT * FROM dp_tasks WHERE {' AND '.join(clauses)} ORDER BY is_frog DESC, created_at ASC"
        with self._conn() as conn:
            rows = conn.execute(sql, params).fetchall()
            return [self._row_to_task(conn, r) for r in rows]

    def create_task(
        self, data: TaskCreate, user_id: str = DEFAULT_USER_ID, *, is_demo: bool = False
    ) -> Task:
        with self._lock:
            existing = self.list_tasks(user_id=user_id)
            is_frog = data.is_frog or data.priority_tier == "frog"
            tier = "frog" if is_frog else data.priority_tier
            enforce_top3_cap(existing, data.scheduled_date, tier, is_frog)

            career_restricted = (
                data.career_restricted
                if data.career_restricted is not None
                else (data.pillar == "office")
            )
            now = utc_now_iso()
            tid = _new_id("task")
            with self._conn() as conn:
                conn.execute(
                    """
                    INSERT INTO dp_tasks(
                        id, user_id, title, notes, pillar, career_restricted, priority_tier,
                        is_frog, status, energy_required, estimated_min, actual_min,
                        scheduled_date, due_at, waiting_on, postpone_count, delay_reason,
                        video_project_id, goal_id, is_demo, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, 0, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)
                    """,
                    (
                        tid,
                        user_id,
                        data.title.strip(),
                        data.notes,
                        data.pillar,
                        int(career_restricted),
                        tier,
                        int(is_frog),
                        data.energy_required,
                        data.estimated_min,
                        data.scheduled_date,
                        data.due_at,
                        data.waiting_on,
                        data.video_project_id,
                        data.goal_id,
                        int(is_demo),
                        now,
                        now,
                    ),
                )
                for idx, step_title in enumerate(data.micro_steps):
                    if step_title.strip():
                        conn.execute(
                            "INSERT INTO dp_micro_steps(id, task_id, title, estimated_min, done, sort_order) VALUES (?, ?, ?, 15, 0, ?)",
                            (_new_id("step"), tid, step_title.strip(), idx),
                        )
                row = conn.execute(
                    "SELECT * FROM dp_tasks WHERE id = ?", (tid,)
                ).fetchone()
                return self._row_to_task(conn, row)

    def update_task(
        self, task_id: str, patch: TaskUpdate, user_id: str = DEFAULT_USER_ID
    ) -> Task:
        with self._lock:
            all_tasks = self.list_tasks(user_id=user_id)
            current = next((t for t in all_tasks if t.id == task_id), None)
            if current is None:
                raise KeyError(f"Task not found: {task_id}")

            new_pillar = patch.pillar if patch.pillar is not None else current.pillar
            new_date = (
                patch.scheduled_date
                if patch.scheduled_date is not None
                else current.scheduled_date
            )
            new_is_frog = (
                patch.is_frog if patch.is_frog is not None else current.is_frog
            )
            if (
                patch.priority_tier is not None
                and patch.priority_tier != "frog"
                and patch.is_frog is None
            ):
                new_is_frog = False
            new_tier = (
                patch.priority_tier
                if patch.priority_tier is not None
                else ("frog" if new_is_frog else current.priority_tier)
            )
            if new_tier == "frog":
                new_is_frog = True
            new_status = patch.status if patch.status is not None else current.status
            if new_status not in ("done", "archived"):
                enforce_top3_cap(
                    all_tasks, new_date, new_tier, new_is_frog, exclude_task_id=task_id
                )

            postpone_count = current.postpone_count + (1 if patch.postpone else 0)
            if patch.postpone and patch.status is None:
                new_status = "postponed"
            career_restricted = (
                patch.career_restricted
                if patch.career_restricted is not None
                else (current.career_restricted or new_pillar == "office")
            )
            now = utc_now_iso()
            with self._conn() as conn:
                conn.execute(
                    """
                    UPDATE dp_tasks SET
                        title=?, notes=?, pillar=?, career_restricted=?, priority_tier=?,
                        is_frog=?, status=?, energy_required=?, estimated_min=?, actual_min=?,
                        scheduled_date=?, due_at=?, waiting_on=?, postpone_count=?,
                        delay_reason=?, updated_at=?
                    WHERE id=? AND user_id=?
                    """,
                    (
                        patch.title.strip()
                        if patch.title is not None
                        else current.title,
                        patch.notes if patch.notes is not None else current.notes,
                        new_pillar,
                        int(career_restricted),
                        new_tier,
                        int(new_is_frog),
                        new_status,
                        patch.energy_required or current.energy_required,
                        patch.estimated_min
                        if patch.estimated_min is not None
                        else current.estimated_min,
                        patch.actual_min
                        if patch.actual_min is not None
                        else current.actual_min,
                        new_date,
                        patch.due_at if patch.due_at is not None else current.due_at,
                        patch.waiting_on
                        if patch.waiting_on is not None
                        else current.waiting_on,
                        postpone_count,
                        patch.delay_reason
                        if patch.delay_reason is not None
                        else current.delay_reason,
                        now,
                        task_id,
                        user_id,
                    ),
                )
                row = conn.execute(
                    "SELECT * FROM dp_tasks WHERE id = ?", (task_id,)
                ).fetchone()
                return self._row_to_task(conn, row)

    def delete_task(self, task_id: str, user_id: str = DEFAULT_USER_ID) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_tasks WHERE id = ? AND user_id = ?", (task_id, user_id)
            )
            return cur.rowcount > 0

    # ── Commitments (Single Canonical Store) ─────────────────────────────────

    def list_commitments(self, user_id: str = DEFAULT_USER_ID) -> list[Commitment]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_commitments WHERE user_id = ? ORDER BY due_date ASC, created_at ASC",
                (user_id,),
            ).fetchall()
            return [
                Commitment(
                    id=r["id"],
                    user_id=r["user_id"],
                    title=r["title"],
                    category=r["category"],
                    due_date=r["due_date"],
                    recurrence_rule=r["recurrence_rule"],
                    notes=r["notes"],
                    status=r["status"],
                    is_demo=bool(r["is_demo"]),
                    created_at=r["created_at"],
                    updated_at=r["updated_at"],
                )
                for r in rows
            ]

    def create_commitment(
        self,
        data: CommitmentCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> Commitment:
        cid = _new_id("comm")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_commitments(
                    id, user_id, title, category, due_date, recurrence_rule, notes,
                    status, is_demo, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
                """,
                (
                    cid,
                    user_id,
                    data.title.strip(),
                    data.category,
                    data.due_date,
                    data.recurrence_rule,
                    data.notes,
                    int(is_demo),
                    now,
                    now,
                ),
            )
            r = conn.execute(
                "SELECT * FROM dp_commitments WHERE id = ?", (cid,)
            ).fetchone()
        return Commitment(
            id=r["id"],
            user_id=r["user_id"],
            title=r["title"],
            category=r["category"],
            due_date=r["due_date"],
            recurrence_rule=r["recurrence_rule"],
            notes=r["notes"],
            status=r["status"],
            is_demo=bool(r["is_demo"]),
            created_at=r["created_at"],
            updated_at=r["updated_at"],
        )

    def update_commitment(
        self,
        commitment_id: str,
        patch: CommitmentUpdate,
        user_id: str = DEFAULT_USER_ID,
    ) -> Commitment:
        items = self.list_commitments(user_id)
        current = next((c for c in items if c.id == commitment_id), None)
        if current is None:
            raise KeyError(f"Commitment not found: {commitment_id}")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                """
                UPDATE dp_commitments SET
                    title=?, category=?, due_date=?, recurrence_rule=?, notes=?, status=?, updated_at=?
                WHERE id=? AND user_id=?
                """,
                (
                    patch.title.strip() if patch.title is not None else current.title,
                    patch.category or current.category,
                    patch.due_date if patch.due_date is not None else current.due_date,
                    patch.recurrence_rule
                    if patch.recurrence_rule is not None
                    else current.recurrence_rule,
                    patch.notes if patch.notes is not None else current.notes,
                    patch.status or current.status,
                    now,
                    commitment_id,
                    user_id,
                ),
            )
            r = conn.execute(
                "SELECT * FROM dp_commitments WHERE id = ?", (commitment_id,)
            ).fetchone()
        return Commitment(
            id=r["id"],
            user_id=r["user_id"],
            title=r["title"],
            category=r["category"],
            due_date=r["due_date"],
            recurrence_rule=r["recurrence_rule"],
            notes=r["notes"],
            status=r["status"],
            is_demo=bool(r["is_demo"]),
            created_at=r["created_at"],
            updated_at=r["updated_at"],
        )

    # ── Time Blocks ──────────────────────────────────────────────────────────

    def _row_to_block(self, r: sqlite3.Row) -> TimeBlock:
        return TimeBlock(
            id=r["id"],
            user_id=r["user_id"],
            local_date=r["local_date"],
            start_min=r["start_min"],
            end_min=r["end_min"],
            category=r["category"],
            title=r["title"],
            protected=bool(r["protected"]),
            task_id=r["task_id"],
            commitment_id=r["commitment_id"],
            ics_uid=r["ics_uid"] if "ics_uid" in r.keys() else None,
            completed=bool(r["completed"]) if "completed" in r.keys() else False,
            is_demo=bool(r["is_demo"]),
        )

    def list_blocks(
        self, local_date: str | None = None, user_id: str = DEFAULT_USER_ID
    ) -> list[TimeBlock]:
        with self._conn() as conn:
            if local_date:
                rows = conn.execute(
                    "SELECT * FROM dp_time_blocks WHERE user_id = ? AND local_date = ? ORDER BY start_min ASC",
                    (user_id, local_date),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM dp_time_blocks WHERE user_id = ? ORDER BY local_date ASC, start_min ASC",
                    (user_id,),
                ).fetchall()
        return [self._row_to_block(r) for r in rows]

    def list_blocks_range(
        self,
        start_date: str,
        end_date: str,
        user_id: str = DEFAULT_USER_ID,
    ) -> list[TimeBlock]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_time_blocks WHERE user_id = ? AND local_date >= ? AND local_date <= ? "
                "ORDER BY local_date ASC, start_min ASC",
                (user_id, start_date, end_date),
            ).fetchall()
        return [self._row_to_block(r) for r in rows]

    def find_block_by_ics_uid(
        self, ics_uid: str, user_id: str = DEFAULT_USER_ID
    ) -> TimeBlock | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM dp_time_blocks WHERE user_id = ? AND ics_uid = ?",
                (user_id, ics_uid),
            ).fetchone()
        return self._row_to_block(row) if row is not None else None

    def create_block(
        self,
        data: TimeBlockCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> TimeBlock:
        with self._lock:
            existing = self.list_blocks(local_date=data.local_date, user_id=user_id)
            conflict = validate_no_overlap(existing, data.start_min, data.end_min)
            if conflict is not None:
                raise OverlapError(conflict)
            bid = _new_id("blk")
            with self._conn() as conn:
                conn.execute(
                    """
                    INSERT INTO dp_time_blocks(
                        id, user_id, local_date, start_min, end_min, category, title,
                        protected, task_id, commitment_id, ics_uid, is_demo
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        bid,
                        user_id,
                        data.local_date,
                        data.start_min,
                        data.end_min,
                        data.category,
                        data.title.strip(),
                        int(data.protected),
                        data.task_id,
                        data.commitment_id,
                        data.ics_uid,
                        int(is_demo),
                    ),
                )
                r = conn.execute(
                    "SELECT * FROM dp_time_blocks WHERE id = ?", (bid,)
                ).fetchone()
        return self._row_to_block(r)

    def update_block(
        self,
        block_id: str,
        patch: TimeBlockUpdate,
        user_id: str = DEFAULT_USER_ID,
    ) -> TimeBlock:
        with self._lock:
            with self._conn() as conn:
                row = conn.execute(
                    "SELECT * FROM dp_time_blocks WHERE id = ? AND user_id = ?",
                    (block_id, user_id),
                ).fetchone()
            if row is None:
                raise KeyError(f"TimeBlock not found: {block_id}")
            current = self._row_to_block(row)
            new_date = patch.local_date if patch.local_date is not None else current.local_date
            new_start = patch.start_min if patch.start_min is not None else current.start_min
            new_end = patch.end_min if patch.end_min is not None else current.end_min
            existing = self.list_blocks(local_date=new_date, user_id=user_id)
            conflict = validate_no_overlap(
                existing, new_start, new_end, exclude_id=block_id
            )
            if conflict is not None:
                raise OverlapError(conflict)
            with self._conn() as conn:
                conn.execute(
                    """
                    UPDATE dp_time_blocks SET
                        local_date=?, start_min=?, end_min=?, category=?, title=?,
                        protected=?, task_id=?, commitment_id=?, completed=?
                    WHERE id=? AND user_id=?
                    """,
                    (
                        new_date,
                        new_start,
                        new_end,
                        patch.category or current.category,
                        patch.title.strip() if patch.title is not None else current.title,
                        int(patch.protected if patch.protected is not None else current.protected),
                        patch.task_id if patch.task_id is not None else current.task_id,
                        patch.commitment_id if patch.commitment_id is not None else current.commitment_id,
                        int(patch.completed if patch.completed is not None else current.completed),
                        block_id,
                        user_id,
                    ),
                )
                r = conn.execute(
                    "SELECT * FROM dp_time_blocks WHERE id = ?", (block_id,)
                ).fetchone()
            return self._row_to_block(r)

    def delete_block(self, block_id: str, user_id: str = DEFAULT_USER_ID) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_time_blocks WHERE id = ? AND user_id = ?",
                (block_id, user_id),
            )
            return cur.rowcount > 0

    def apply_day_plan(
        self,
        action_id: str,
        *,
        selected_block_indices: list[int] | None = None,
        selected_task_indices: list[int] | None = None,
        selected_update_indices: list[int] | None = None,
        user_id: str = DEFAULT_USER_ID,
    ) -> dict[str, Any]:
        """Atomically apply a proposed day plan inside a single SQLite transaction.

        If any invariant fails (e.g. Top-3 cap exceeded or block overlap), the entire
        SQLite transaction rolls back so zero partial blocks/tasks are committed.
        """
        with self._lock:
            action = self.get_pending_action(action_id, user_id)
            if action is None:
                raise KeyError(f"Pending action not found: {action_id}")
            if action.status == "dismissed":
                raise ValueError("Pending action was dismissed and cannot be applied")
            if action.status == "applied":
                return {
                    "action_id": action.action_id,
                    "already_applied": True,
                    "result": action.result,
                }
            if action.kind != "day_plan":
                raise ValueError(f"Pending action {action_id} is not a day_plan (got {action.kind})")

            plan = ProposedDayPlan(**action.payload)
            blk_idxs = (
                set(selected_block_indices)
                if selected_block_indices is not None
                else set(range(len(plan.blocks)))
            )
            tsk_idxs = (
                set(selected_task_indices)
                if selected_task_indices is not None
                else set(range(len(plan.new_tasks)))
            )
            upd_idxs = (
                set(selected_update_indices)
                if selected_update_indices is not None
                else set(range(len(plan.task_updates)))
            )

            created_blocks: list[dict[str, Any]] = []
            created_tasks: list[dict[str, Any]] = []
            updated_tasks: list[dict[str, Any]] = []
            now = utc_now_iso()

            with self._conn() as conn:
                # Snapshot existing tasks and blocks inside the single transaction
                task_rows = conn.execute(
                    "SELECT * FROM dp_tasks WHERE user_id = ?", (user_id,)
                ).fetchall()
                in_tx_tasks = [self._row_to_task(conn, r) for r in task_rows]

                # 1. Apply selected task updates
                for idx, upd in enumerate(plan.task_updates):
                    if idx not in upd_idxs:
                        continue
                    cur = next((t for t in in_tx_tasks if t.id == upd.task_id), None)
                    if cur is None:
                        continue
                    new_date = upd.scheduled_date if upd.scheduled_date is not None else cur.scheduled_date
                    new_is_frog = upd.is_frog if upd.is_frog is not None else cur.is_frog
                    new_tier = upd.priority_tier if upd.priority_tier is not None else ("frog" if new_is_frog else cur.priority_tier)
                    if new_tier == "frog":
                        new_is_frog = True
                    new_status = upd.status if upd.status is not None else cur.status
                    if new_status not in ("done", "archived"):
                        enforce_top3_cap(
                            in_tx_tasks, new_date, new_tier, new_is_frog, exclude_task_id=cur.id
                        )
                    conn.execute(
                        "UPDATE dp_tasks SET scheduled_date=?, priority_tier=?, is_frog=?, status=?, updated_at=? "
                        "WHERE id=? AND user_id=?",
                        (new_date, new_tier, int(new_is_frog), new_status, now, cur.id, user_id),
                    )
                    refreshed = cur.model_copy(
                        update={
                            "scheduled_date": new_date,
                            "priority_tier": new_tier,
                            "is_frog": new_is_frog,
                            "status": new_status,
                            "updated_at": now,
                        }
                    )
                    in_tx_tasks = [refreshed if t.id == cur.id else t for t in in_tx_tasks]
                    updated_tasks.append(refreshed.model_dump())

                # 2. Create selected new tasks
                for idx, nt in enumerate(plan.new_tasks):
                    if idx not in tsk_idxs:
                        continue
                    sched_date = nt.scheduled_date or plan.local_date
                    is_frog = nt.is_frog or nt.priority_tier == "frog"
                    tier = "frog" if is_frog else nt.priority_tier
                    enforce_top3_cap(in_tx_tasks, sched_date, tier, is_frog)
                    tid = _new_id("tsk")
                    career_restricted = nt.pillar == "office"
                    conn.execute(
                        """
                        INSERT INTO dp_tasks(
                            id, user_id, title, notes, pillar, career_restricted, priority_tier,
                            is_frog, status, energy_required, estimated_min, actual_min,
                            scheduled_date, due_at, waiting_on, postpone_count, delay_reason,
                            video_project_id, goal_id, is_demo, created_at, updated_at
                        ) VALUES (?, ?, ?, '', ?, ?, ?, ?, 'todo', ?, ?, 0, ?, NULL, NULL, 0, NULL, NULL, NULL, 0, ?, ?)
                        """,
                        (
                            tid,
                            user_id,
                            nt.title.strip(),
                            nt.pillar,
                            int(career_restricted),
                            tier,
                            int(is_frog),
                            nt.energy_required,
                            nt.estimated_min,
                            sched_date,
                            now,
                            now,
                        ),
                    )
                    t_row = conn.execute("SELECT * FROM dp_tasks WHERE id = ?", (tid,)).fetchone()
                    t_obj = self._row_to_task(conn, t_row)
                    in_tx_tasks.append(t_obj)
                    created_tasks.append(t_obj.model_dump())

                # 3. Create selected time blocks (overlap-checked inside transaction)
                blocks_cache: dict[str, list[TimeBlock]] = {}
                for idx, blk in enumerate(plan.blocks):
                    if idx not in blk_idxs:
                        continue
                    if blk.local_date not in blocks_cache:
                        b_rows = conn.execute(
                            "SELECT * FROM dp_time_blocks WHERE user_id = ? AND local_date = ? ORDER BY start_min ASC",
                            (user_id, blk.local_date),
                        ).fetchall()
                        blocks_cache[blk.local_date] = [self._row_to_block(r) for r in b_rows]
                    conflict = validate_no_overlap(
                        blocks_cache[blk.local_date], blk.start_min, blk.end_min
                    )
                    if conflict is not None:
                        raise OverlapError(conflict)
                    bid = _new_id("blk")
                    conn.execute(
                        """
                        INSERT INTO dp_time_blocks(
                            id, user_id, local_date, start_min, end_min, category, title,
                            protected, task_id, commitment_id, ics_uid, is_demo
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0)
                        """,
                        (
                            bid,
                            user_id,
                            blk.local_date,
                            blk.start_min,
                            blk.end_min,
                            blk.category,
                            blk.title.strip(),
                            int(blk.protected),
                            blk.task_id,
                        ),
                    )
                    b_row = conn.execute("SELECT * FROM dp_time_blocks WHERE id = ?", (bid,)).fetchone()
                    b_obj = self._row_to_block(b_row)
                    blocks_cache[blk.local_date].append(b_obj)
                    created_blocks.append(b_obj.model_dump())

                result_obj = {
                    "local_date": plan.local_date,
                    "created_blocks": created_blocks,
                    "created_tasks": created_tasks,
                    "updated_tasks": updated_tasks,
                }
                conn.execute(
                    "UPDATE dp_pending_actions SET status='applied', result_json=? WHERE action_id=? AND user_id=?",
                    (json.dumps(result_obj), action_id, user_id),
                )
            return {
                "action_id": action_id,
                "already_applied": False,
                "result": result_obj,
            }

    # ── Focus Timer & Distractions ───────────────────────────────────────────

    def _row_to_focus(self, r: sqlite3.Row) -> FocusSession:
        elapsed, remaining = _compute_focus_elapsed(r)
        return FocusSession(
            id=r["id"],
            user_id=r["user_id"],
            task_id=r["task_id"],
            label=r["label"],
            started_at_utc=r["started_at_utc"],
            paused_at_utc=r["paused_at_utc"],
            paused_accumulated_sec=r["paused_accumulated_sec"],
            target_sec=r["target_sec"],
            status=r["status"],
            elapsed_sec=elapsed,
            remaining_sec=remaining,
        )

    def get_active_focus(self, user_id: str = DEFAULT_USER_ID) -> FocusSession | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM dp_focus_sessions WHERE user_id = ? AND status IN ('running', 'paused') ORDER BY started_at_utc DESC LIMIT 1",
                (user_id,),
            ).fetchone()
            return self._row_to_focus(row) if row else None

    def list_focus_sessions(self, user_id: str = DEFAULT_USER_ID) -> list[FocusSession]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_focus_sessions WHERE user_id = ? ORDER BY started_at_utc DESC",
                (user_id,),
            ).fetchall()
            return [self._row_to_focus(r) for r in rows]

    def start_focus(
        self, req: FocusStartRequest, user_id: str = DEFAULT_USER_ID
    ) -> FocusSession:
        now = utc_now_iso()
        fid = _new_id("foc")
        with self._conn() as conn:
            # Auto-cancel any dangling running/paused session so only 1 is active
            conn.execute(
                "UPDATE dp_focus_sessions SET status='cancelled', paused_at_utc=? WHERE user_id=? AND status IN ('running', 'paused')",
                (now, user_id),
            )
            conn.execute(
                """
                INSERT INTO dp_focus_sessions(
                    id, user_id, task_id, label, started_at_utc, paused_at_utc,
                    paused_accumulated_sec, target_sec, status
                ) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, 'running')
                """,
                (
                    fid,
                    user_id,
                    req.task_id,
                    req.label.strip(),
                    now,
                    req.target_min * 60,
                ),
            )
            r = conn.execute(
                "SELECT * FROM dp_focus_sessions WHERE id = ?", (fid,)
            ).fetchone()
            return self._row_to_focus(r)

    def update_focus(
        self, req: FocusActionRequest, user_id: str = DEFAULT_USER_ID
    ) -> FocusSession | None:
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        with self._conn() as conn:
            if req.session_id:
                row = conn.execute(
                    "SELECT * FROM dp_focus_sessions WHERE id = ? AND user_id = ?",
                    (req.session_id, user_id),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT * FROM dp_focus_sessions WHERE user_id = ? AND status IN ('running', 'paused') ORDER BY started_at_utc DESC LIMIT 1",
                    (user_id,),
                ).fetchone()
            if row is None:
                return None

            fid = row["id"]
            status = row["status"]
            paused_acc = int(row["paused_accumulated_sec"] or 0)
            paused_at = row["paused_at_utc"]

            if req.action == "pause" and status == "running":
                conn.execute(
                    "UPDATE dp_focus_sessions SET status='paused', paused_at_utc=? WHERE id=?",
                    (now, fid),
                )
            elif req.action == "resume" and status == "paused" and paused_at:
                delta = max(
                    0, int((now_dt - datetime.fromisoformat(paused_at)).total_seconds())
                )
                conn.execute(
                    "UPDATE dp_focus_sessions SET status='running', paused_at_utc=NULL, paused_accumulated_sec=? WHERE id=?",
                    (paused_acc + delta, fid),
                )
            elif req.action in ("complete", "cancel"):
                final_status = "completed" if req.action == "complete" else "cancelled"
                end_ts = paused_at if status == "paused" and paused_at else now
                conn.execute(
                    "UPDATE dp_focus_sessions SET status=?, paused_at_utc=? WHERE id=?",
                    (final_status, end_ts, fid),
                )
                if final_status == "completed" and row["task_id"]:
                    elapsed, _ = _compute_focus_elapsed(row, now_dt)
                    added_min = max(1, round(elapsed / 60))
                    conn.execute(
                        "UPDATE dp_tasks SET actual_min = actual_min + ?, updated_at = ? WHERE id = ?",
                        (added_min, now, row["task_id"]),
                    )
            r = conn.execute(
                "SELECT * FROM dp_focus_sessions WHERE id = ?", (fid,)
            ).fetchone()
            return self._row_to_focus(r)

    def list_distractions(self, session_id: str | None = None) -> list[Distraction]:
        with self._conn() as conn:
            if session_id:
                rows = conn.execute(
                    "SELECT * FROM dp_distractions WHERE session_id = ? ORDER BY created_at DESC",
                    (session_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM dp_distractions ORDER BY created_at DESC LIMIT 50"
                ).fetchall()
        return [
            Distraction(
                id=r["id"],
                session_id=r["session_id"],
                text=r["text"],
                created_at=r["created_at"],
                promoted_task_id=r["promoted_task_id"],
            )
            for r in rows
        ]

    def add_distraction(self, req: DistractionCreate) -> Distraction:
        did = _new_id("dist")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO dp_distractions(id, session_id, text, created_at) VALUES (?, ?, ?, ?)",
                (did, req.session_id, req.text.strip(), now),
            )
            r = conn.execute(
                "SELECT * FROM dp_distractions WHERE id = ?", (did,)
            ).fetchone()
        return Distraction(
            id=r["id"],
            session_id=r["session_id"],
            text=r["text"],
            created_at=r["created_at"],
            promoted_task_id=r["promoted_task_id"],
        )

    def promote_distraction_to_task(
        self,
        distraction_id: str,
        *,
        pillar: str = "life",
        scheduled_date: str | None = None,
        user_id: str = DEFAULT_USER_ID,
    ) -> Task:
        with self._lock:
            with self._conn() as conn:
                r = conn.execute(
                    "SELECT * FROM dp_distractions WHERE id = ?", (distraction_id,)
                ).fetchone()
            if r is None:
                raise KeyError(f"Distraction not found: {distraction_id}")
            if r["promoted_task_id"]:
                existing = self.list_tasks(user_id=user_id)
                found = next(
                    (t for t in existing if t.id == r["promoted_task_id"]), None
                )
                if found is not None:
                    return found
            task = self.create_task(
                TaskCreate(
                    title=r["text"],
                    pillar=pillar,  # type: ignore[arg-type]
                    scheduled_date=scheduled_date,
                    estimated_min=15,
                ),
                user_id=user_id,
            )
            with self._conn() as conn:
                conn.execute(
                    "UPDATE dp_distractions SET promoted_task_id = ? WHERE id = ?",
                    (task.id, distraction_id),
                )
            return task

    # ── YouTube Channels & Projects ──────────────────────────────────────────

    def list_channels(self) -> list[Channel]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM dp_channels ORDER BY id ASC").fetchall()
        return [
            Channel(
                id=r["id"],
                slug=r["slug"],
                name=r["name"],
                description=r["description"],
                wip_limit=r["wip_limit"],
                enforce_text_free_visuals=bool(r["enforce_text_free_visuals"]),
                weekly_short_target=r["weekly_short_target"],
                biweekly_long_target=r["biweekly_long_target"],
            )
            for r in rows
        ]

    def update_channel(self, channel_id: str, patch: ChannelUpdate) -> Channel:
        channels = self.list_channels()
        ch = next(
            (c for c in channels if c.id == channel_id or c.slug == channel_id), None
        )
        if ch is None:
            raise KeyError(f"Channel not found: {channel_id}")
        updated = ch.model_copy(update=patch.model_dump(exclude_none=True))
        with self._conn() as conn:
            conn.execute(
                """
                UPDATE dp_channels SET wip_limit=?, enforce_text_free_visuals=?,
                weekly_short_target=?, biweekly_long_target=? WHERE id=?
                """,
                (
                    updated.wip_limit,
                    int(updated.enforce_text_free_visuals),
                    updated.weekly_short_target,
                    updated.biweekly_long_target,
                    updated.id,
                ),
            )
        return updated

    def list_videos(
        self, channel_id: str | None = None, user_id: str = DEFAULT_USER_ID
    ) -> list[VideoProject]:
        with self._conn() as conn:
            if channel_id:
                rows = conn.execute(
                    "SELECT * FROM dp_video_projects WHERE user_id = ? AND channel_id = ? ORDER BY updated_at DESC",
                    (user_id, channel_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM dp_video_projects WHERE user_id = ? ORDER BY updated_at DESC",
                    (user_id,),
                ).fetchall()
        return [
            VideoProject(
                id=r["id"],
                user_id=r["user_id"],
                channel_id=r["channel_id"],
                title=r["title"],
                format=r["format"],
                stage=r["stage"],
                effort=r["effort"],
                impact=r["impact"],
                source_url=r["source_url"],
                validated=bool(r["validated"]),
                text_free_verified=bool(r["text_free_verified"]),
                asset_license_notes=r["asset_license_notes"],
                target_publish_date=r["target_publish_date"],
                notes=r["notes"],
                is_demo=bool(r["is_demo"]),
                created_at=r["created_at"],
                updated_at=r["updated_at"],
            )
            for r in rows
        ]

    def create_video(
        self,
        data: VideoProjectCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> VideoProject:
        with self._lock:
            channels = self.list_channels()
            ch = next(
                (
                    c
                    for c in channels
                    if c.id == data.channel_id or c.slug == data.channel_id
                ),
                None,
            )
            if ch is None:
                raise KeyError(f"Channel not found: {data.channel_id}")
            existing = self.list_videos(channel_id=ch.id, user_id=user_id)
            wip = check_wip_limit(ch, existing, data.stage)
            if not wip.allowed and not data.force_wip:
                raise WipLimitError(
                    wip.warning or "WIP limit reached", wip.active_count, wip.wip_limit
                )

            vid = _new_id("vid")
            now = utc_now_iso()
            with self._conn() as conn:
                conn.execute(
                    """
                    INSERT INTO dp_video_projects(
                        id, user_id, channel_id, title, format, stage, effort, impact,
                        source_url, validated, text_free_verified, asset_license_notes,
                        target_publish_date, notes, is_demo, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?, ?, ?)
                    """,
                    (
                        vid,
                        user_id,
                        ch.id,
                        data.title.strip(),
                        data.format,
                        data.stage,
                        data.effort,
                        data.impact,
                        data.source_url,
                        int(data.validated),
                        data.target_publish_date,
                        data.notes,
                        int(is_demo),
                        now,
                        now,
                    ),
                )
                r = conn.execute(
                    "SELECT * FROM dp_video_projects WHERE id = ?", (vid,)
                ).fetchone()
        return VideoProject(
            id=r["id"],
            user_id=r["user_id"],
            channel_id=r["channel_id"],
            title=r["title"],
            format=r["format"],
            stage=r["stage"],
            effort=r["effort"],
            impact=r["impact"],
            source_url=r["source_url"],
            validated=bool(r["validated"]),
            text_free_verified=bool(r["text_free_verified"]),
            asset_license_notes=r["asset_license_notes"],
            target_publish_date=r["target_publish_date"],
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
            created_at=r["created_at"],
            updated_at=r["updated_at"],
        )

    def update_video(
        self,
        project_id: str,
        patch: VideoProjectUpdate,
        user_id: str = DEFAULT_USER_ID,
    ) -> VideoProject:
        with self._lock:
            all_vids = self.list_videos(user_id=user_id)
            current = next((v for v in all_vids if v.id == project_id), None)
            if current is None:
                raise KeyError(f"Video project not found: {project_id}")
            channels = self.list_channels()
            ch = next(c for c in channels if c.id == current.channel_id)
            updated = current.model_copy(
                update=patch.model_dump(exclude_none=True, exclude={"force_wip"})
            )
            if patch.stage is not None and patch.stage != current.stage:
                wip = check_wip_limit(ch, all_vids, patch.stage, project_id=project_id)
                if not wip.allowed and not patch.force_wip:
                    raise WipLimitError(
                        wip.warning or "WIP limit reached",
                        wip.active_count,
                        wip.wip_limit,
                    )
                qa_issues = check_channel_b_qa(ch, updated, patch.stage)
                if qa_issues:
                    raise ValueError(" ".join(qa_issues))

            now = utc_now_iso()
            with self._conn() as conn:
                conn.execute(
                    """
                    UPDATE dp_video_projects SET
                        title=?, format=?, stage=?, effort=?, impact=?, source_url=?,
                        validated=?, text_free_verified=?, asset_license_notes=?,
                        target_publish_date=?, notes=?, updated_at=?
                    WHERE id=? AND user_id=?
                    """,
                    (
                        updated.title.strip(),
                        updated.format,
                        updated.stage,
                        updated.effort,
                        updated.impact,
                        updated.source_url,
                        int(updated.validated),
                        int(updated.text_free_verified),
                        updated.asset_license_notes,
                        updated.target_publish_date,
                        updated.notes,
                        now,
                        project_id,
                        user_id,
                    ),
                )
        return updated.model_copy(update={"updated_at": now})

    def delete_video(self, project_id: str, user_id: str = DEFAULT_USER_ID) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_video_projects WHERE id = ? AND user_id = ?",
                (project_id, user_id),
            )
            return cur.rowcount > 0

    # ── Goals & Learning ─────────────────────────────────────────────────────

    def list_goals(self, user_id: str = DEFAULT_USER_ID) -> list[Goal]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_goals WHERE user_id = ? ORDER BY area ASC, title ASC",
                (user_id,),
            ).fetchall()
            out: list[Goal] = []
            for r in rows:
                ms_rows = conn.execute(
                    "SELECT * FROM dp_goal_milestones WHERE goal_id = ?", (r["id"],)
                ).fetchall()
                milestones = [
                    GoalMilestone(
                        id=m["id"],
                        goal_id=m["goal_id"],
                        title=m["title"],
                        done=bool(m["done"]),
                        due_date=m["due_date"],
                    )
                    for m in ms_rows
                ]
                if milestones:
                    pct = round(
                        (sum(1 for m in milestones if m.done) / len(milestones)) * 100
                    )
                elif r["metric_target"] > 0:
                    pct = min(
                        100, round((r["metric_current"] / r["metric_target"]) * 100)
                    )
                else:
                    pct = 0
                out.append(
                    Goal(
                        id=r["id"],
                        user_id=r["user_id"],
                        area=r["area"],
                        title=r["title"],
                        metric_label=r["metric_label"],
                        metric_current=r["metric_current"],
                        metric_target=r["metric_target"],
                        target_date=r["target_date"],
                        status=r["status"],
                        cover_image=(
                            r["cover_image"] if "cover_image" in r.keys() else None
                        ),
                        is_demo=bool(r["is_demo"]),
                        milestones=milestones,
                        progress_pct=pct,
                    )
                )
            return out

    def create_goal(
        self, data: GoalCreate, user_id: str = DEFAULT_USER_ID, *, is_demo: bool = False
    ) -> Goal:
        gid = _new_id("goal")
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_goals(
                    id, user_id, area, title, metric_label, metric_current,
                    metric_target, target_date, status, cover_image, is_demo
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
                """,
                (
                    gid,
                    user_id,
                    data.area,
                    data.title.strip(),
                    data.metric_label,
                    data.metric_current,
                    data.metric_target,
                    data.target_date,
                    data.cover_image,
                    int(is_demo),
                ),
            )
            for m_title in data.milestones:
                if m_title.strip():
                    conn.execute(
                        "INSERT INTO dp_goal_milestones(id, goal_id, title, done) VALUES (?, ?, ?, 0)",
                        (_new_id("ms"), gid, m_title.strip()),
                    )
        return next(g for g in self.list_goals(user_id) if g.id == gid)

    def toggle_milestone(self, milestone_id: str, done: bool) -> GoalMilestone:
        with self._conn() as conn:
            cur = conn.execute(
                "UPDATE dp_goal_milestones SET done = ? WHERE id = ?",
                (int(done), milestone_id),
            )
            if cur.rowcount == 0:
                raise KeyError(f"Milestone not found: {milestone_id}")
            r = conn.execute(
                "SELECT * FROM dp_goal_milestones WHERE id = ?", (milestone_id,)
            ).fetchone()
        return GoalMilestone(
            id=r["id"],
            goal_id=r["goal_id"],
            title=r["title"],
            done=bool(r["done"]),
            due_date=r["due_date"],
        )

    def update_goal(
        self, goal_id: str, patch: GoalUpdate, user_id: str = DEFAULT_USER_ID
    ) -> Goal:
        with self._lock:
            goals = self.list_goals(user_id)
            current = next((g for g in goals if g.id == goal_id), None)
            if current is None:
                raise KeyError(f"Goal not found: {goal_id}")
            with self._conn() as conn:
                conn.execute(
                    """
                    UPDATE dp_goals SET
                        title=?, metric_current=?, metric_target=?, target_date=?,
                        status=?, cover_image=?
                    WHERE id=? AND user_id=?
                    """,
                    (
                        patch.title.strip()
                        if patch.title is not None
                        else current.title,
                        patch.metric_current
                        if patch.metric_current is not None
                        else current.metric_current,
                        patch.metric_target
                        if patch.metric_target is not None
                        else current.metric_target,
                        patch.target_date
                        if patch.target_date is not None
                        else current.target_date,
                        patch.status or current.status,
                        patch.cover_image
                        if patch.cover_image is not None
                        else current.cover_image,
                        goal_id,
                        user_id,
                    ),
                )
            return next(g for g in self.list_goals(user_id) if g.id == goal_id)

    def delete_goal(self, goal_id: str, user_id: str = DEFAULT_USER_ID) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_goals WHERE id = ? AND user_id = ?", (goal_id, user_id)
            )
            return cur.rowcount > 0

    def list_learning(self, user_id: str = DEFAULT_USER_ID) -> list[LearningItem]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_learning_items WHERE user_id = ?", (user_id,)
            ).fetchall()
        return [
            LearningItem(
                id=r["id"],
                user_id=r["user_id"],
                topic=r["topic"],
                source=r["source"],
                status=r["status"],
                notes=r["notes"],
                is_demo=bool(r["is_demo"]),
            )
            for r in rows
        ]

    def create_learning(
        self,
        data: LearningItemCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> LearningItem:
        lid = _new_id("lrn")
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO dp_learning_items(id, user_id, topic, source, status, notes, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    lid,
                    user_id,
                    data.topic.strip(),
                    data.source,
                    data.status,
                    data.notes,
                    int(is_demo),
                ),
            )
            r = conn.execute(
                "SELECT * FROM dp_learning_items WHERE id = ?", (lid,)
            ).fetchone()
        return LearningItem(
            id=r["id"],
            user_id=r["user_id"],
            topic=r["topic"],
            source=r["source"],
            status=r["status"],
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
        )

    def update_learning(
        self, item_id: str, patch: LearningItemUpdate, user_id: str = DEFAULT_USER_ID
    ) -> LearningItem:
        with self._lock:
            items = self.list_learning(user_id)
            current = next((i for i in items if i.id == item_id), None)
            if current is None:
                raise KeyError(f"Learning item not found: {item_id}")
            with self._conn() as conn:
                conn.execute(
                    "UPDATE dp_learning_items SET topic=?, source=?, status=?, notes=? WHERE id=? AND user_id=?",
                    (
                        patch.topic.strip()
                        if patch.topic is not None
                        else current.topic,
                        patch.source if patch.source is not None else current.source,
                        patch.status or current.status,
                        patch.notes if patch.notes is not None else current.notes,
                        item_id,
                        user_id,
                    ),
                )
                r = conn.execute(
                    "SELECT * FROM dp_learning_items WHERE id = ?", (item_id,)
                ).fetchone()
        return LearningItem(
            id=r["id"],
            user_id=r["user_id"],
            topic=r["topic"],
            source=r["source"],
            status=r["status"],
            notes=r["notes"],
            is_demo=bool(r["is_demo"]),
        )

    def delete_learning(self, item_id: str, user_id: str = DEFAULT_USER_ID) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_learning_items WHERE id = ? AND user_id = ?",
                (item_id, user_id),
            )
            return cur.rowcount > 0

    # ── Habits, Energy & Daily Check-ins ─────────────────────────────────────

    def list_habits(self, user_id: str = DEFAULT_USER_ID) -> list[Habit]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_habits WHERE user_id = ? AND active = 1 ORDER BY title ASC",
                (user_id,),
            ).fetchall()
        return [
            Habit(
                id=r["id"],
                user_id=r["user_id"],
                title=r["title"],
                target_min=r["target_min"],
                grace_days_per_week=r["grace_days_per_week"],
                active=bool(r["active"]),
                is_demo=bool(r["is_demo"]),
            )
            for r in rows
        ]

    def create_habit(
        self,
        data: HabitCreate,
        user_id: str = DEFAULT_USER_ID,
        *,
        is_demo: bool = False,
    ) -> Habit:
        hid = _new_id("hab")
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO dp_habits(id, user_id, title, target_min, grace_days_per_week, active, is_demo) VALUES (?, ?, ?, ?, ?, 1, ?)",
                (
                    hid,
                    user_id,
                    data.title.strip(),
                    data.target_min,
                    data.grace_days_per_week,
                    int(is_demo),
                ),
            )
            r = conn.execute("SELECT * FROM dp_habits WHERE id = ?", (hid,)).fetchone()
        return Habit(
            id=r["id"],
            user_id=r["user_id"],
            title=r["title"],
            target_min=r["target_min"],
            grace_days_per_week=r["grace_days_per_week"],
            active=bool(r["active"]),
            is_demo=bool(r["is_demo"]),
        )

    def list_habit_logs(self, user_id: str = DEFAULT_USER_ID) -> list[HabitLog]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT hl.* FROM dp_habit_logs hl
                JOIN dp_habits h ON h.id = hl.habit_id
                WHERE h.user_id = ?
                ORDER BY hl.local_date DESC
                """,
                (user_id,),
            ).fetchall()
        return [
            HabitLog(
                id=r["id"],
                habit_id=r["habit_id"],
                local_date=r["local_date"],
                status=r["status"],
            )
            for r in rows
        ]

    def log_habit(
        self, data: HabitLogCreate, user_id: str = DEFAULT_USER_ID
    ) -> HabitLog:
        lid = _new_id("hlog")
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_habit_logs(id, habit_id, local_date, status)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(habit_id, local_date) DO UPDATE SET status=excluded.status
                """,
                (lid, data.habit_id, data.local_date, data.status),
            )
            r = conn.execute(
                "SELECT * FROM dp_habit_logs WHERE habit_id = ? AND local_date = ?",
                (data.habit_id, data.local_date),
            ).fetchone()
        return HabitLog(
            id=r["id"],
            habit_id=r["habit_id"],
            local_date=r["local_date"],
            status=r["status"],
        )

    def delete_habit(
        self, habit_id: str, user_id: str = DEFAULT_USER_ID
    ) -> bool:
        with self._conn() as conn:
            conn.execute(
                """
                DELETE FROM dp_habit_logs
                WHERE habit_id = ?
                  AND habit_id IN (SELECT id FROM dp_habits WHERE user_id = ?)
                """,
                (habit_id, user_id),
            )
            cur = conn.execute(
                "DELETE FROM dp_habits WHERE id = ? AND user_id = ?",
                (habit_id, user_id),
            )
            return cur.rowcount > 0

    def delete_habit_log(
        self, habit_id: str, local_date: str, user_id: str = DEFAULT_USER_ID
    ) -> bool:
        with self._conn() as conn:
            cur = conn.execute(
                """
                DELETE FROM dp_habit_logs
                WHERE habit_id = ? AND local_date = ?
                  AND habit_id IN (SELECT id FROM dp_habits WHERE user_id = ?)
                """,
                (habit_id, local_date, user_id),
            )
            return cur.rowcount > 0

    def list_habit_logs_range(
        self, start_date: str, end_date: str, user_id: str = DEFAULT_USER_ID
    ) -> list[HabitLog]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT hl.* FROM dp_habit_logs hl
                JOIN dp_habits h ON h.id = hl.habit_id
                WHERE h.user_id = ?
                  AND hl.local_date >= ?
                  AND hl.local_date <= ?
                ORDER BY hl.local_date ASC
                """,
                (user_id, start_date, end_date),
            ).fetchall()
        return [
            HabitLog(
                id=r["id"],
                habit_id=r["habit_id"],
                local_date=r["local_date"],
                status=r["status"],
            )
            for r in rows
        ]

    def list_energy_logs(self, user_id: str = DEFAULT_USER_ID) -> list[EnergyLog]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_energy_logs WHERE user_id = ? ORDER BY local_date ASC",
                (user_id,),
            ).fetchall()
        return [
            EnergyLog(
                local_date=r["local_date"],
                morning_energy=r["morning_energy"],
                evening_energy=r["evening_energy"],
                bedtime_hhmm=r["bedtime_hhmm"],
                wake_hhmm=r["wake_hhmm"],
                sleep_min_actual=r["sleep_min_actual"],
                notes=r["notes"],
            )
            for r in rows
        ]

    def upsert_energy_log(
        self, data: EnergyLog, user_id: str = DEFAULT_USER_ID
    ) -> EnergyLog:
        sleep_min = data.sleep_min_actual
        if sleep_min is None and data.bedtime_hhmm and data.wake_hhmm:
            sleep_min = sleep_opportunity_minutes(data.bedtime_hhmm, data.wake_hhmm)
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_energy_logs(
                    user_id, local_date, morning_energy, evening_energy,
                    bedtime_hhmm, wake_hhmm, sleep_min_actual, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, local_date) DO UPDATE SET
                    morning_energy=COALESCE(excluded.morning_energy, dp_energy_logs.morning_energy),
                    evening_energy=COALESCE(excluded.evening_energy, dp_energy_logs.evening_energy),
                    bedtime_hhmm=COALESCE(excluded.bedtime_hhmm, dp_energy_logs.bedtime_hhmm),
                    wake_hhmm=COALESCE(excluded.wake_hhmm, dp_energy_logs.wake_hhmm),
                    sleep_min_actual=COALESCE(excluded.sleep_min_actual, dp_energy_logs.sleep_min_actual),
                    notes=CASE WHEN excluded.notes != '' THEN excluded.notes ELSE dp_energy_logs.notes END
                """,
                (
                    user_id,
                    data.local_date,
                    data.morning_energy,
                    data.evening_energy,
                    data.bedtime_hhmm,
                    data.wake_hhmm,
                    sleep_min,
                    data.notes,
                ),
            )
            r = conn.execute(
                "SELECT * FROM dp_energy_logs WHERE user_id = ? AND local_date = ?",
                (user_id, data.local_date),
            ).fetchone()
        return EnergyLog(
            local_date=r["local_date"],
            morning_energy=r["morning_energy"],
            evening_energy=r["evening_energy"],
            bedtime_hhmm=r["bedtime_hhmm"],
            wake_hhmm=r["wake_hhmm"],
            sleep_min_actual=r["sleep_min_actual"],
            notes=r["notes"],
        )

    def get_checkin(
        self, local_date: str, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin:
        with self._conn() as conn:
            r = conn.execute(
                "SELECT * FROM dp_daily_checkins WHERE user_id = ? AND local_date = ?",
                (user_id, local_date),
            ).fetchone()
        if r is None:
            return DailyCheckin(local_date=local_date)
        return DailyCheckin(
            local_date=r["local_date"],
            main_outcome=r["main_outcome"],
            why=r["why"],
            definition_of_done=r["definition_of_done"],
            likely_obstacle=r["likely_obstacle"],
            if_then_plan=r["if_then_plan"],
            office_shutdown_done=bool(r["office_shutdown_done"]),
            evening_review_done=bool(r["evening_review_done"]),
            evening_wins=r["evening_wins"],
            evening_carry_note=r["evening_carry_note"],
            hydration_glasses=(
                int(r["hydration_glasses"] or 0)
                if "hydration_glasses" in r.keys()
                else 0
            ),
            mood=r["mood"] if "mood" in r.keys() else None,
        )

    def upsert_checkin(
        self, data: DailyCheckin, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_daily_checkins(
                    user_id, local_date, main_outcome, why, definition_of_done,
                    likely_obstacle, if_then_plan, office_shutdown_done,
                    evening_review_done, evening_wins, evening_carry_note,
                    hydration_glasses, mood
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, local_date) DO UPDATE SET
                    main_outcome=excluded.main_outcome,
                    why=excluded.why,
                    definition_of_done=excluded.definition_of_done,
                    likely_obstacle=excluded.likely_obstacle,
                    if_then_plan=excluded.if_then_plan,
                    office_shutdown_done=excluded.office_shutdown_done,
                    evening_review_done=excluded.evening_review_done,
                    evening_wins=excluded.evening_wins,
                    evening_carry_note=excluded.evening_carry_note,
                    hydration_glasses=excluded.hydration_glasses,
                    mood=excluded.mood
                """,
                (
                    user_id,
                    data.local_date,
                    data.main_outcome,
                    data.why,
                    data.definition_of_done,
                    data.likely_obstacle,
                    data.if_then_plan,
                    int(data.office_shutdown_done),
                    int(data.evening_review_done),
                    data.evening_wins,
                    data.evening_carry_note,
                    max(0, min(16, int(data.hydration_glasses))),
                    data.mood,
                ),
            )
        return data

    def update_wellness(
        self, patch: WellnessUpdate, user_id: str = DEFAULT_USER_ID
    ) -> DailyCheckin:
        settings = self.get_settings(user_id)
        local_date = patch.local_date or local_today_str(settings.timezone)
        with self._lock:
            current = self.get_checkin(local_date, user_id)
            hydration = current.hydration_glasses
            if patch.hydration_glasses is not None:
                hydration = patch.hydration_glasses
            elif patch.hydration_delta is not None:
                hydration = hydration + patch.hydration_delta
            hydration = max(0, min(16, int(hydration)))

            mood = current.mood
            if patch.clear_mood:
                mood = None
            elif patch.mood is not None:
                mood = patch.mood

            with self._conn() as conn:
                conn.execute(
                    """
                    INSERT INTO dp_daily_checkins(
                        user_id, local_date, hydration_glasses, mood
                    ) VALUES (?, ?, ?, ?)
                    ON CONFLICT(user_id, local_date) DO UPDATE SET
                        hydration_glasses=excluded.hydration_glasses,
                        mood=excluded.mood
                    """,
                    (user_id, local_date, hydration, mood),
                )
            return self.get_checkin(local_date, user_id)

    def list_checkins(self, user_id: str = DEFAULT_USER_ID) -> list[DailyCheckin]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_daily_checkins WHERE user_id = ? ORDER BY local_date DESC",
                (user_id,),
            ).fetchall()
        return [
            DailyCheckin(
                local_date=r["local_date"],
                main_outcome=r["main_outcome"],
                why=r["why"],
                definition_of_done=r["definition_of_done"],
                likely_obstacle=r["likely_obstacle"],
                if_then_plan=r["if_then_plan"],
                office_shutdown_done=bool(r["office_shutdown_done"]),
                evening_review_done=bool(r["evening_review_done"]),
                evening_wins=r["evening_wins"],
                evening_carry_note=r["evening_carry_note"],
                hydration_glasses=(
                    int(r["hydration_glasses"] or 0)
                    if "hydration_glasses" in r.keys()
                    else 0
                ),
                mood=r["mood"] if "mood" in r.keys() else None,
            )
            for r in rows
        ]

    # ── Coach Chat History ───────────────────────────────────────────────────

    def add_chat_message(
        self,
        *,
        persona: str,
        role: str,
        content: str,
        user_id: str = DEFAULT_USER_ID,
    ) -> CoachChatMessage:
        mid = _new_id("msg")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO dp_chat_messages(id, user_id, persona, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (mid, user_id, persona, role, content, now),
            )
        return CoachChatMessage(
            id=mid,
            user_id=user_id,
            persona=persona,
            role=role,  # type: ignore[arg-type]
            content=content,
            created_at=now,
        )

    def list_chat_messages(
        self, *, limit: int = 50, user_id: str = DEFAULT_USER_ID
    ) -> list[CoachChatMessage]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_chat_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                (user_id, limit),
            ).fetchall()
        return [
            CoachChatMessage(
                id=r["id"],
                user_id=r["user_id"],
                persona=r["persona"],
                role=r["role"],
                content=r["content"],
                created_at=r["created_at"],
            )
            for r in reversed(rows)
        ]

    def clear_chat_messages(self, user_id: str = DEFAULT_USER_ID) -> int:
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_chat_messages WHERE user_id = ?", (user_id,)
            )
            return cur.rowcount

    def purge_old_chat_messages(
        self, retention_days: int, user_id: str = DEFAULT_USER_ID
    ) -> int:
        cutoff = (
            datetime.now(timezone.utc) - timedelta(days=max(1, retention_days))
        ).isoformat()
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM dp_chat_messages WHERE user_id = ? AND created_at < ?",
                (user_id, cutoff),
            )
            return cur.rowcount

    # ── Pending Actions (Idempotent Voice & UI Approval Bridge) ──────────────

    def create_pending_action(
        self,
        kind: str,
        summary: str,
        payload: dict[str, Any],
        user_id: str = DEFAULT_USER_ID,
    ) -> PendingAction:
        aid = _new_id("act")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO dp_pending_actions(
                    action_id, user_id, kind, summary, payload_json, status, result_json, created_at
                ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, ?)
                """,
                (aid, user_id, kind, summary, json.dumps(payload), now),
            )
        return PendingAction(
            action_id=aid,
            user_id=user_id,
            kind=kind,
            summary=summary,
            payload=payload,
            status="pending",
            result=None,
            created_at=now,
        )

    def get_pending_action(
        self, action_id: str, user_id: str = DEFAULT_USER_ID
    ) -> PendingAction | None:
        with self._conn() as conn:
            r = conn.execute(
                "SELECT * FROM dp_pending_actions WHERE action_id = ? AND user_id = ?",
                (action_id, user_id),
            ).fetchone()
        if r is None:
            return None
        return PendingAction(
            action_id=r["action_id"],
            user_id=r["user_id"],
            kind=r["kind"],
            summary=r["summary"],
            payload=json.loads(r["payload_json"] or "{}"),
            status=r["status"],
            result=json.loads(r["result_json"]) if r["result_json"] else None,
            created_at=r["created_at"],
        )

    def apply_pending_action(
        self, action_id: str, user_id: str = DEFAULT_USER_ID
    ) -> PendingAction:
        with self._lock:
            action = self.get_pending_action(action_id, user_id)
            if action is None:
                raise KeyError(f"Pending action not found: {action_id}")
            if action.status == "dismissed":
                raise ValueError("Pending action was dismissed and cannot be applied")
            # Idempotent: already applied actions return stored result without duplicating
            if action.status == "applied":
                return action

            result: dict[str, Any] = {}
            kind = action.kind
            p = action.payload
            if kind == "create_task":
                created = self.create_task(TaskCreate(**p), user_id=user_id)
                result = {"task": created.model_dump()}
            elif kind == "start_focus":
                sess = self.start_focus(FocusStartRequest(**p), user_id=user_id)
                result = {"focus": sess.model_dump()}
            elif kind == "toggle_heavy_workday":
                s = self.update_settings(
                    DayPilotSettingsUpdate(
                        heavy_workday_mode=bool(p.get("enabled", True))
                    ),
                    user_id=user_id,
                )
                result = {"heavy_workday_mode": s.heavy_workday_mode}
            elif kind == "create_block":
                blk = self.create_block(TimeBlockCreate(**p), user_id=user_id)
                result = {"block": blk.model_dump()}
            elif kind == "apply_weekly_blocks":
                created_blocks: list[dict[str, Any]] = []
                skipped = 0
                for raw_blk in p.get("blocks", []):
                    try:
                        blk = self.create_block(
                            TimeBlockCreate(**raw_blk), user_id=user_id
                        )
                        created_blocks.append(blk.model_dump())
                    except OverlapError:
                        skipped += 1
                result = {
                    "created_count": len(created_blocks),
                    "skipped_overlaps": skipped,
                }
            elif kind == "push_youtube_stage":
                vid = self.update_video(
                    p["project_id"],
                    VideoProjectUpdate(
                        stage=p["stage"], force_wip=bool(p.get("force_wip", False))
                    ),
                    user_id=user_id,
                )
                result = {"project": vid.model_dump()}
            elif kind == "log_energy":
                elog = self.upsert_energy_log(EnergyLog(**p), user_id=user_id)
                result = {"energy": elog.model_dump()}
            elif kind == "create_commitment":
                cm = self.create_commitment(CommitmentCreate(**p), user_id=user_id)
                result = {"commitment": cm.model_dump()}
            elif kind == "create_goal":
                g = self.create_goal(GoalCreate(**p), user_id=user_id)
                result = {"goal": g.model_dump()}
            elif kind == "create_habit":
                h = self.create_habit(HabitCreate(**p), user_id=user_id)
                result = {"habit": h.model_dump()}
            elif kind == "create_video":
                v = self.create_video(VideoProjectCreate(**p), user_id=user_id)
                result = {"video": v.model_dump()}
            elif kind == "create_learning":
                item = self.create_learning(LearningItemCreate(**p), user_id=user_id)
                result = {"learning": item.model_dump()}
            elif kind == "delete_block":
                deleted = self.delete_block(str(p["block_id"]), user_id=user_id)
                result = {"deleted": deleted, "block_id": str(p["block_id"])}
            elif kind == "delete_task":
                deleted = self.delete_task(str(p["task_id"]), user_id=user_id)
                result = {"deleted": deleted, "task_id": str(p["task_id"])}
            else:
                raise ValueError(f"Unsupported action kind: {kind}")

            with self._conn() as conn:
                conn.execute(
                    "UPDATE dp_pending_actions SET status='applied', result_json=? WHERE action_id=? AND user_id=?",
                    (json.dumps(result), action_id, user_id),
                )
            return action.model_copy(update={"status": "applied", "result": result})

    def dismiss_pending_action(
        self, action_id: str, user_id: str = DEFAULT_USER_ID
    ) -> PendingAction:
        with self._lock:
            action = self.get_pending_action(action_id, user_id)
            if action is None:
                raise KeyError(f"Pending action not found: {action_id}")
            if action.status == "applied":
                return action
            with self._conn() as conn:
                conn.execute(
                    "UPDATE dp_pending_actions SET status='dismissed' WHERE action_id=? AND user_id=?",
                    (action_id, user_id),
                )
            return action.model_copy(update={"status": "dismissed"})

    # ── Reminders & Backups ──────────────────────────────────────────────────

    @staticmethod
    def _row_to_reminder(r: sqlite3.Row) -> ReminderJob:
        return ReminderJob(
            id=r["id"],
            user_id=r["user_id"],
            idempotency_key=r["idempotency_key"],
            title=r["title"],
            body=r["body"],
            scheduled_for_utc=r["scheduled_for_utc"],
            status=r["status"],
            attempts=r["attempts"],
            delivered_at=r["delivered_at"],
        )

    def enqueue_reminder_row(
        self,
        *,
        idempotency_key: str,
        title: str,
        body: str,
        scheduled_for_utc: str,
        user_id: str = DEFAULT_USER_ID,
    ) -> ReminderJob:
        rid = _new_id("rem")
        with self._conn() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO dp_reminder_jobs(
                    id, user_id, idempotency_key, title, body, scheduled_for_utc,
                    status, attempts, delivered_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, NULL)
                """,
                (rid, user_id, idempotency_key, title, body, scheduled_for_utc),
            )
            r = conn.execute(
                "SELECT * FROM dp_reminder_jobs WHERE idempotency_key = ?",
                (idempotency_key,),
            ).fetchone()
        return self._row_to_reminder(r)

    def suppress_quiet_reminders(
        self, now_iso: str, *, user_id: str = DEFAULT_USER_ID
    ) -> int:
        with self._conn() as conn:
            cur = conn.execute(
                "UPDATE dp_reminder_jobs SET status='suppressed_quiet' WHERE user_id=? AND status='pending' AND scheduled_for_utc <= ?",
                (user_id, now_iso),
            )
            return cur.rowcount

    def claim_due_reminders(
        self, now_iso: str, *, user_id: str = DEFAULT_USER_ID
    ) -> list[ReminderJob]:
        due: list[ReminderJob] = []
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT * FROM dp_reminder_jobs
                WHERE user_id = ?
                  AND scheduled_for_utc <= ?
                  AND status = 'pending'
                ORDER BY scheduled_for_utc ASC
                """,
                (user_id, now_iso),
            ).fetchall()
            for r in rows:
                new_attempts = int(r["attempts"]) + 1
                conn.execute(
                    "UPDATE dp_reminder_jobs SET status='delivered', attempts=?, delivered_at=? WHERE id=?",
                    (new_attempts, now_iso, r["id"]),
                )
                due.append(
                    ReminderJob(
                        id=r["id"],
                        user_id=r["user_id"],
                        idempotency_key=r["idempotency_key"],
                        title=r["title"],
                        body=r["body"],
                        scheduled_for_utc=r["scheduled_for_utc"],
                        status="delivered",
                        attempts=new_attempts,
                        delivered_at=now_iso,
                    )
                )
        return due

    def ack_reminder_row(
        self, reminder_id: str, *, user_id: str = DEFAULT_USER_ID
    ) -> ReminderJob:
        with self._conn() as conn:
            cur = conn.execute(
                "UPDATE dp_reminder_jobs SET status='acked' WHERE id=? AND user_id=?",
                (reminder_id, user_id),
            )
            if cur.rowcount == 0:
                raise KeyError(f"Reminder not found: {reminder_id}")
            r = conn.execute(
                "SELECT * FROM dp_reminder_jobs WHERE id=?", (reminder_id,)
            ).fetchone()
        return self._row_to_reminder(r)

    def record_backup_log(
        self, *, backup_path: str, size_bytes: int, verified: bool
    ) -> BackupLog:
        bid = _new_id("bkp")
        now = utc_now_iso()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO dp_backup_logs(id, backup_path, size_bytes, verified, created_at) VALUES (?, ?, ?, ?, ?)",
                (bid, backup_path, size_bytes, int(verified), now),
            )
        return BackupLog(
            id=bid,
            backup_path=backup_path,
            size_bytes=size_bytes,
            verified=verified,
            created_at=now,
        )

    def list_reminders(self, user_id: str = DEFAULT_USER_ID) -> list[ReminderJob]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_reminder_jobs WHERE user_id = ? ORDER BY scheduled_for_utc DESC LIMIT 100",
                (user_id,),
            ).fetchall()
        return [
            ReminderJob(
                id=r["id"],
                user_id=r["user_id"],
                idempotency_key=r["idempotency_key"],
                title=r["title"],
                body=r["body"],
                scheduled_for_utc=r["scheduled_for_utc"],
                status=r["status"],
                attempts=r["attempts"],
                delivered_at=r["delivered_at"],
            )
            for r in rows
        ]

    def list_backup_logs(self) -> list[BackupLog]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM dp_backup_logs ORDER BY created_at DESC LIMIT 30"
            ).fetchall()
        return [
            BackupLog(
                id=r["id"],
                backup_path=r["backup_path"],
                size_bytes=r["size_bytes"],
                verified=bool(r["verified"]),
                created_at=r["created_at"],
            )
            for r in rows
        ]

    # ── Removable Demo Seed ──────────────────────────────────────────────────

    def seed_demo_data(self, user_id: str = DEFAULT_USER_ID) -> dict[str, int]:
        self.clear_demo_data(user_id)
        today = local_today_str(self.get_settings(user_id).timezone)

        counts = {
            "tasks": 0,
            "blocks": 0,
            "videos": 0,
            "commitments": 0,
            "habits": 0,
            "goals": 0,
        }
        # Generic office task (respects strict privacy guidance)
        self.create_task(
            TaskCreate(
                title="Priority office deliverable #1",
                notes="Generic personal tracker only — no confidential notes.",
                pillar="office",
                priority_tier="frog",
                is_frog=True,
                energy_required="high",
                estimated_min=60,
                scheduled_date=today,
            ),
            user_id=user_id,
            is_demo=True,
        )
        self.create_task(
            TaskCreate(
                title="[AI YT] Script 60s local LLM workflow Short",
                pillar="youtube",
                priority_tier="core",
                energy_required="high",
                estimated_min=35,
                scheduled_date=today,
            ),
            user_id=user_id,
            is_demo=True,
        )
        self.create_task(
            TaskCreate(
                title="25m evening walk + mobility reset",
                pillar="life",
                priority_tier="core",
                energy_required="low",
                estimated_min=25,
                scheduled_date=today,
            ),
            user_id=user_id,
            is_demo=True,
        )
        counts["tasks"] = 3

        # Seed default anchors for today if none exist yet
        existing_blocks = self.list_blocks(local_date=today, user_id=user_id)
        if not existing_blocks:
            for tpl in DEFAULT_WEEKDAY_TIMETABLE:
                try:
                    self.create_block(
                        TimeBlockCreate(
                            local_date=today,
                            start_min=parse_hhmm(tpl["start_hhmm"]),
                            end_min=parse_hhmm(tpl["end_hhmm"]),
                            category=tpl["category"],
                            title=tpl["title"],
                            protected=tpl["protected"],
                        ),
                        user_id=user_id,
                        is_demo=True,
                    )
                    counts["blocks"] += 1
                except OverlapError:
                    pass

        self.create_video(
            VideoProjectCreate(
                channel_id="ch_ai_tech",
                title="Local Qwen 3.5 + Voice Agent in 60 Seconds",
                format="short",
                stage="script",
                effort=2,
                impact=5,
                validated=True,
            ),
            user_id=user_id,
            is_demo=True,
        )
        self.create_video(
            VideoProjectCreate(
                channel_id="ch_entertainment",
                title="Neon Sentinel — Episode 1 Rooftop Teaser",
                format="short",
                stage="research",
                effort=4,
                impact=5,
                validated=True,
            ),
            user_id=user_id,
            is_demo=True,
        )
        counts["videos"] = 2

        self.create_commitment(
            CommitmentCreate(
                title="Electricity & broadband bill check",
                category="bill",
                due_date=today,
                recurrence_rule="monthly",
            ),
            user_id=user_id,
            is_demo=True,
        )
        counts["commitments"] = 1

        for title, mins in [("Exercise (25m)", 25), ("Meditation (15m)", 15)]:
            self.create_habit(
                HabitCreate(title=title, target_min=mins), user_id=user_id, is_demo=True
            )
            counts["habits"] += 1

        self.create_goal(
            GoalCreate(
                area="youtube_ai",
                title="Publish 12 AI & Tech Shorts this month",
                metric_label="Shorts published",
                metric_current=3,
                metric_target=12,
                milestones=[
                    "Lock repeatable 60s script template",
                    "Batch 3 demos on Sunday",
                    "Publish 12 Shorts",
                ],
            ),
            user_id=user_id,
            is_demo=True,
        )
        counts["goals"] = 1
        return counts

    def clear_demo_data(self, user_id: str = DEFAULT_USER_ID) -> dict[str, int]:
        deleted: dict[str, int] = {}
        with self._conn() as conn:
            for tbl in (
                "dp_time_blocks",
                "dp_tasks",
                "dp_video_projects",
                "dp_commitments",
                "dp_habits",
                "dp_goals",
                "dp_learning_items",
            ):
                cur = conn.execute(
                    f"DELETE FROM {tbl} WHERE user_id = ? AND is_demo = 1", (user_id,)
                )
                deleted[tbl] = cur.rowcount
        return deleted


_REPO_SINGLETON: SQLiteDayPilotRepo | None = None
_REPO_LOCK = threading.Lock()


def get_daypilot_repo() -> SQLiteDayPilotRepo:
    global _REPO_SINGLETON
    with _REPO_LOCK:
        if _REPO_SINGLETON is None:
            _REPO_SINGLETON = SQLiteDayPilotRepo()
        return _REPO_SINGLETON


def set_daypilot_repo(repo: SQLiteDayPilotRepo | None) -> None:
    """Override the process-wide repository (used by tests)."""
    global _REPO_SINGLETON
    with _REPO_LOCK:
        _REPO_SINGLETON = repo
