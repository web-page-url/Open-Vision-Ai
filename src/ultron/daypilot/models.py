"""Pydantic v2 domain models & API contracts for DayPilot.

Zero FastAPI, SQLite, React, or LLM dependencies.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from ultron.daypilot import DEFAULT_TZ, DEFAULT_USER_ID

AIMode = Literal["offline", "local", "cloud"]
Pillar = Literal["office", "youtube", "life"]
PriorityTier = Literal["frog", "core", "normal", "backlog"]
TaskStatus = Literal["todo", "in_progress", "done", "postponed", "archived"]
EnergyLevel = Literal["high", "medium", "low"]
CommitmentCategory = Literal["family", "bill", "appointment", "renewal"]
CommitmentStatus = Literal["pending", "done", "skipped"]
BlockCategory = Literal["office", "youtube", "life", "commitment", "anchor", "buffer"]
FocusStatus = Literal["running", "paused", "completed", "cancelled"]
VideoStage = Literal[
    "idea",
    "research",
    "script",
    "record",
    "edit",
    "qa",
    "published",
]
HabitLogStatus = Literal["done", "rest", "grace", "missed"]
PendingActionStatus = Literal["pending", "applied", "dismissed"]
GoalArea = Literal[
    "career",
    "youtube_ai",
    "youtube_ent",
    "health",
    "family",
    "finance",
    "learning",
]


def _validate_hhmm(value: str) -> str:
    parts = value.strip().split(":")
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        raise ValueError(f"Invalid HH:MM time: {value!r}")
    hh, mm = int(parts[0]), int(parts[1])
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        raise ValueError(f"Out-of-range HH:MM time: {value!r}")
    return f"{hh:02d}:{mm:02d}"


class TimetableTemplateBlock(BaseModel):
    start_hhmm: str
    end_hhmm: str
    category: BlockCategory
    title: str
    protected: bool = False

    @field_validator("start_hhmm", "end_hhmm")
    @classmethod
    def _check_time(cls, v: str) -> str:
        return _validate_hhmm(v)


class DayPilotSettings(BaseModel):
    user_id: str = DEFAULT_USER_ID
    timezone: str = DEFAULT_TZ
    bedtime_hhmm: str = "22:30"
    wake_hhmm: str = "06:15"
    sleep_target_min: int = Field(default=465, ge=360, le=600)
    creator_ceiling_min: int = Field(default=240, ge=30, le=480)
    quiet_start_hhmm: str = "22:00"
    quiet_end_hhmm: str = "06:15"
    ai_mode: AIMode = "offline"
    allow_cloud_career_context: bool = False
    chat_retention_days: int = Field(default=30, ge=1, le=365)
    heavy_workday_mode: bool = False
    office_mode_active: bool = False
    display_name: str = ""
    show_scenic_backdrop: bool = True
    timetable: list[TimetableTemplateBlock] = Field(default_factory=list)
    weekend_timetable: list[TimetableTemplateBlock] = Field(default_factory=list)

    @field_validator("bedtime_hhmm", "wake_hhmm", "quiet_start_hhmm", "quiet_end_hhmm")
    @classmethod
    def _check_hhmm(cls, v: str) -> str:
        return _validate_hhmm(v)


class DayPilotSettingsUpdate(BaseModel):
    timezone: str | None = None
    bedtime_hhmm: str | None = None
    wake_hhmm: str | None = None
    sleep_target_min: int | None = Field(default=None, ge=360, le=600)
    creator_ceiling_min: int | None = Field(default=None, ge=30, le=480)
    quiet_start_hhmm: str | None = None
    quiet_end_hhmm: str | None = None
    ai_mode: AIMode | None = None
    allow_cloud_career_context: bool | None = None
    chat_retention_days: int | None = Field(default=None, ge=1, le=365)
    heavy_workday_mode: bool | None = None
    office_mode_active: bool | None = None
    display_name: str | None = Field(default=None, max_length=60)
    show_scenic_backdrop: bool | None = None
    timetable: list[TimetableTemplateBlock] | None = None
    weekend_timetable: list[TimetableTemplateBlock] | None = None

    @field_validator("bedtime_hhmm", "wake_hhmm", "quiet_start_hhmm", "quiet_end_hhmm")
    @classmethod
    def _check_optional_hhmm(cls, v: str | None) -> str | None:
        return _validate_hhmm(v) if v is not None else None


class MicroStep(BaseModel):
    id: str
    task_id: str
    title: str
    estimated_min: int = Field(default=15, ge=2, le=120)
    done: bool = False
    sort_order: int = 0


class Task(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    title: str
    notes: str = ""
    pillar: Pillar = "life"
    career_restricted: bool = False
    priority_tier: PriorityTier = "normal"
    is_frog: bool = False
    status: TaskStatus = "todo"
    energy_required: EnergyLevel = "medium"
    estimated_min: int = Field(default=25, ge=2, le=480)
    actual_min: int = Field(default=0, ge=0)
    scheduled_date: str | None = None
    due_at: str | None = None
    waiting_on: str | None = None
    postpone_count: int = 0
    delay_reason: str | None = None
    video_project_id: str | None = None
    goal_id: str | None = None
    is_demo: bool = False
    created_at: str
    updated_at: str
    micro_steps: list[MicroStep] = Field(default_factory=list)


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    notes: str = ""
    pillar: Pillar = "life"
    career_restricted: bool | None = None
    priority_tier: PriorityTier = "normal"
    is_frog: bool = False
    energy_required: EnergyLevel = "medium"
    estimated_min: int = Field(default=25, ge=2, le=480)
    scheduled_date: str | None = None
    due_at: str | None = None
    waiting_on: str | None = None
    video_project_id: str | None = None
    goal_id: str | None = None
    micro_steps: list[str] = Field(default_factory=list)


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    notes: str | None = None
    pillar: Pillar | None = None
    career_restricted: bool | None = None
    priority_tier: PriorityTier | None = None
    is_frog: bool | None = None
    status: TaskStatus | None = None
    energy_required: EnergyLevel | None = None
    estimated_min: int | None = Field(default=None, ge=2, le=480)
    actual_min: int | None = Field(default=None, ge=0)
    scheduled_date: str | None = None
    due_at: str | None = None
    waiting_on: str | None = None
    postpone: bool = False
    delay_reason: str | None = None


class Commitment(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    title: str
    category: CommitmentCategory = "family"
    due_date: str | None = None
    recurrence_rule: str | None = None
    notes: str = ""
    status: CommitmentStatus = "pending"
    is_demo: bool = False
    created_at: str
    updated_at: str


class CommitmentCreate(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    category: CommitmentCategory = "family"
    due_date: str | None = None
    recurrence_rule: str | None = None
    notes: str = ""


class CommitmentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    category: CommitmentCategory | None = None
    due_date: str | None = None
    recurrence_rule: str | None = None
    notes: str | None = None
    status: CommitmentStatus | None = None


class TimeBlock(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    local_date: str
    start_min: int = Field(ge=0, le=1439)
    end_min: int = Field(ge=1, le=1440)
    category: BlockCategory = "life"
    title: str
    protected: bool = False
    task_id: str | None = None
    commitment_id: str | None = None
    ics_uid: str | None = None
    completed: bool = False
    is_demo: bool = False


class TimeBlockCreate(BaseModel):
    local_date: str
    start_min: int = Field(ge=0, le=1439)
    end_min: int = Field(ge=1, le=1440)
    category: BlockCategory = "life"
    title: str = Field(min_length=1, max_length=200)
    protected: bool = False
    task_id: str | None = None
    commitment_id: str | None = None
    ics_uid: str | None = None


class TimeBlockUpdate(BaseModel):
    local_date: str | None = None
    start_min: int | None = Field(default=None, ge=0, le=1439)
    end_min: int | None = Field(default=None, ge=1, le=1440)
    category: BlockCategory | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    protected: bool | None = None
    task_id: str | None = None
    commitment_id: str | None = None
    completed: bool | None = None


class ApplyTemplateRequest(BaseModel):
    template: Literal["weekday", "weekend"] = "weekday"
    start_date: str
    days: int = Field(default=1, ge=1, le=7)


class CloneYesterdayRequest(BaseModel):
    target_date: str
    include_protected: bool = False


class ProposedPlanBlock(BaseModel):
    local_date: str
    start_min: int = Field(ge=0, le=1439)
    end_min: int = Field(ge=1, le=1440)
    category: BlockCategory = "life"
    title: str = Field(min_length=1, max_length=200)
    protected: bool = False
    task_id: str | None = None


class ProposedPlanTask(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    pillar: Pillar = "life"
    priority_tier: PriorityTier = "normal"
    is_frog: bool = False
    energy_required: EnergyLevel = "medium"
    estimated_min: int = Field(default=25, ge=5, le=480)
    scheduled_date: str | None = None


class ProposedPlanTaskUpdate(BaseModel):
    task_id: str
    scheduled_date: str | None = None
    priority_tier: PriorityTier | None = None
    is_frog: bool | None = None
    status: TaskStatus | None = None


class ProposedDayPlan(BaseModel):
    local_date: str
    rationale: str = ""
    blocks: list[ProposedPlanBlock] = Field(default_factory=list)
    new_tasks: list[ProposedPlanTask] = Field(default_factory=list)
    task_updates: list[ProposedPlanTaskUpdate] = Field(default_factory=list)
    skipped_conflicts: list[str] = Field(default_factory=list)


class ApplyPlanRequest(BaseModel):
    action_id: str
    selected_block_indices: list[int] | None = None
    selected_task_indices: list[int] | None = None
    selected_update_indices: list[int] | None = None


class OverlapSuggestion(BaseModel):
    start_min: int
    end_min: int
    label: str


class OverlapConflict(BaseModel):
    conflicting_block: TimeBlock
    message: str
    suggestions: list[OverlapSuggestion] = Field(default_factory=list)


class FocusSession(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    task_id: str | None = None
    label: str
    started_at_utc: str
    paused_at_utc: str | None = None
    paused_accumulated_sec: int = 0
    target_sec: int = Field(default=1500, ge=60, le=10800)
    status: FocusStatus = "running"
    elapsed_sec: int = 0
    remaining_sec: int = 0


class FocusStartRequest(BaseModel):
    task_id: str | None = None
    label: str = Field(default="Deep Focus", min_length=1, max_length=200)
    target_min: int = Field(default=25, ge=1, le=180)


class FocusActionRequest(BaseModel):
    action: Literal["pause", "resume", "complete", "cancel"]
    session_id: str | None = None


class Distraction(BaseModel):
    id: str
    session_id: str | None = None
    text: str
    created_at: str
    promoted_task_id: str | None = None


class DistractionCreate(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    session_id: str | None = None


class Channel(BaseModel):
    id: str
    slug: str
    name: str
    description: str = ""
    wip_limit: int = Field(default=2, ge=1, le=10)
    enforce_text_free_visuals: bool = False
    weekly_short_target: int = 2
    biweekly_long_target: int = 1


class ChannelUpdate(BaseModel):
    wip_limit: int | None = Field(default=None, ge=1, le=10)
    enforce_text_free_visuals: bool | None = None
    weekly_short_target: int | None = Field(default=None, ge=0, le=14)
    biweekly_long_target: int | None = Field(default=None, ge=0, le=7)


class VideoProject(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    channel_id: str
    title: str
    format: Literal["short", "long"] = "short"
    stage: VideoStage = "idea"
    effort: int = Field(default=3, ge=1, le=5)
    impact: int = Field(default=4, ge=1, le=5)
    source_url: str = ""
    validated: bool = False
    text_free_verified: bool = False
    asset_license_notes: str = ""
    target_publish_date: str | None = None
    notes: str = ""
    is_demo: bool = False
    created_at: str
    updated_at: str


class VideoProjectCreate(BaseModel):
    channel_id: str
    title: str = Field(min_length=1, max_length=240)
    format: Literal["short", "long"] = "short"
    stage: VideoStage = "idea"
    effort: int = Field(default=3, ge=1, le=5)
    impact: int = Field(default=4, ge=1, le=5)
    source_url: str = ""
    validated: bool = False
    target_publish_date: str | None = None
    notes: str = ""
    force_wip: bool = False


class VideoProjectUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    format: Literal["short", "long"] | None = None
    stage: VideoStage | None = None
    effort: int | None = Field(default=None, ge=1, le=5)
    impact: int | None = Field(default=None, ge=1, le=5)
    source_url: str | None = None
    validated: bool | None = None
    text_free_verified: bool | None = None
    asset_license_notes: str | None = None
    target_publish_date: str | None = None
    notes: str | None = None
    force_wip: bool = False


class GoalMilestone(BaseModel):
    id: str
    goal_id: str
    title: str
    done: bool = False
    due_date: str | None = None


class Goal(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    area: GoalArea
    title: str
    metric_label: str = ""
    metric_current: float = 0.0
    metric_target: float = 1.0
    target_date: str | None = None
    status: Literal["active", "completed", "paused"] = "active"
    cover_image: str | None = None
    is_demo: bool = False
    milestones: list[GoalMilestone] = Field(default_factory=list)
    progress_pct: int = 0


class GoalCreate(BaseModel):
    area: GoalArea
    title: str = Field(min_length=1, max_length=240)
    metric_label: str = ""
    metric_current: float = 0.0
    metric_target: float = Field(default=1.0, gt=0)
    target_date: str | None = None
    cover_image: str | None = None
    milestones: list[str] = Field(default_factory=list)


class GoalUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    metric_label: str | None = None
    metric_current: float | None = None
    metric_target: float | None = Field(default=None, gt=0)
    target_date: str | None = None
    status: Literal["active", "completed", "paused"] | None = None
    cover_image: str | None = None


class LearningItem(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    topic: str
    source: str = ""
    status: Literal["queued", "active", "completed"] = "queued"
    notes: str = ""
    is_demo: bool = False


class LearningItemCreate(BaseModel):
    topic: str = Field(min_length=1, max_length=240)
    source: str = ""
    status: Literal["queued", "active", "completed"] = "queued"
    notes: str = ""


class LearningItemUpdate(BaseModel):
    topic: str | None = Field(default=None, min_length=1, max_length=240)
    source: str | None = None
    status: Literal["queued", "active", "completed"] | None = None
    notes: str | None = None


class CoachChatMessage(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    persona: str = "jarvis"
    role: Literal["user", "assistant"]
    content: str
    created_at: str


class Habit(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    title: str
    target_min: int = 15
    grace_days_per_week: int = 1
    active: bool = True
    is_demo: bool = False


class HabitCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    target_min: int = Field(default=15, ge=1, le=240)
    grace_days_per_week: int = Field(default=1, ge=0, le=3)


class HabitLog(BaseModel):
    id: str
    habit_id: str
    local_date: str
    status: HabitLogStatus


class HabitLogCreate(BaseModel):
    habit_id: str
    local_date: str
    status: HabitLogStatus


class EnergyLog(BaseModel):
    local_date: str
    morning_energy: int | None = Field(default=None, ge=1, le=5)
    evening_energy: int | None = Field(default=None, ge=1, le=5)
    bedtime_hhmm: str | None = None
    wake_hhmm: str | None = None
    sleep_min_actual: int | None = None
    notes: str = ""


MoodLevel = Literal["rough", "low", "okay", "good", "great"]


class DailyCheckin(BaseModel):
    local_date: str
    main_outcome: str = ""
    why: str = ""
    definition_of_done: str = ""
    likely_obstacle: str = ""
    if_then_plan: str = ""
    office_shutdown_done: bool = False
    evening_review_done: bool = False
    evening_wins: str = ""
    evening_carry_note: str = ""
    hydration_glasses: int = Field(default=0, ge=0, le=16)
    mood: MoodLevel | None = None


class WellnessUpdate(BaseModel):
    local_date: str | None = None
    hydration_glasses: int | None = Field(default=None, ge=0, le=16)
    hydration_delta: int | None = Field(default=None, ge=-16, le=16)
    mood: MoodLevel | None = None
    clear_mood: bool = False


class PendingAction(BaseModel):
    action_id: str
    user_id: str = DEFAULT_USER_ID
    kind: str
    summary: str
    payload: dict[str, Any] = Field(default_factory=dict)
    status: PendingActionStatus = "pending"
    result: dict[str, Any] | None = None
    created_at: str


class RolloverItem(BaseModel):
    task_id: str
    title: str
    pillar: Pillar
    scheduled_date: str
    postpone_count: int
    estimated_min: int


class SleepEvaluation(BaseModel):
    bedtime_hhmm: str
    wake_hhmm: str
    minutes: int
    hours_label: str
    gentle_flag: bool
    note: str


class IndicatorMetric(BaseModel):
    key: Literal["execution", "focus", "consistency", "balance", "recovery"]
    label: str
    value: float | None = None
    unit: str
    sample_size: int
    date_range: str
    summary: str
    insufficient_data: bool = False
    details: dict[str, Any] = Field(default_factory=dict)


class FrictionItem(BaseModel):
    task_id: str
    title: str
    pillar: Pillar
    career_restricted: bool = False
    postpone_count: int
    delay_reason: str | None = None
    estimated_min: int


class ReminderJob(BaseModel):
    id: str
    user_id: str = DEFAULT_USER_ID
    idempotency_key: str
    title: str
    body: str
    scheduled_for_utc: str
    status: Literal["pending", "delivered", "acked", "suppressed_quiet"] = "pending"
    attempts: int = 0
    delivered_at: str | None = None


class BackupLog(BaseModel):
    id: str
    backup_path: str
    size_bytes: int
    verified: bool
    created_at: str
