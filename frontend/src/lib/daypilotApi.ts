import { authHeaders, getBase } from './api';

export type AIMode = 'offline' | 'local' | 'cloud';
export type Pillar = 'office' | 'youtube' | 'life';
export type PriorityTier = 'frog' | 'core' | 'normal' | 'backlog';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'postponed' | 'archived';
export type EnergyLevel = 'high' | 'medium' | 'low';
export type CommitmentCategory = 'family' | 'bill' | 'appointment' | 'renewal';
export type BlockCategory = 'office' | 'youtube' | 'life' | 'commitment' | 'anchor' | 'buffer';
export type VideoStage = 'idea' | 'research' | 'script' | 'record' | 'edit' | 'qa' | 'published';
export type HabitLogStatus = 'done' | 'rest' | 'grace' | 'missed';
export type MoodLevel = 'rough' | 'low' | 'okay' | 'good' | 'great';
export type GoalArea = 'career' | 'youtube_ai' | 'youtube_ent' | 'health' | 'family' | 'finance' | 'learning';

export interface TimetableTemplateBlock {
  start_hhmm: string;
  end_hhmm: string;
  category: BlockCategory;
  title: string;
  protected: boolean;
}

export interface DayPilotSettings {
  user_id: string;
  timezone: string;
  bedtime_hhmm: string;
  wake_hhmm: string;
  sleep_target_min: number;
  creator_ceiling_min: number;
  quiet_start_hhmm: string;
  quiet_end_hhmm: string;
  ai_mode: AIMode;
  allow_cloud_career_context: boolean;
  chat_retention_days: number;
  heavy_workday_mode: boolean;
  office_mode_active: boolean;
  display_name?: string;
  show_scenic_backdrop?: boolean;
  timetable: TimetableTemplateBlock[];
  weekend_timetable?: TimetableTemplateBlock[];
}

export interface SleepEvaluation {
  bedtime_hhmm: string;
  wake_hhmm: string;
  minutes: number;
  hours_label: string;
  gentle_flag: boolean;
  note: string;
}

export interface CreatorCapacity {
  planned_min: number;
  ceiling_min: number;
  base_ceiling_min: number;
  heavy_workday: boolean;
  over_ceiling: boolean;
  remaining_min: number;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  pillar: Pillar;
  career_restricted: boolean;
  priority_tier: PriorityTier;
  is_frog: boolean;
  status: TaskStatus;
  energy_required: EnergyLevel;
  estimated_min: number;
  actual_min: number;
  scheduled_date: string | null;
  due_at: string | null;
  waiting_on: string | null;
  postpone_count: number;
  delay_reason: string | null;
  video_project_id: string | null;
  goal_id: string | null;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface Commitment {
  id: string;
  title: string;
  category: CommitmentCategory;
  due_date: string | null;
  recurrence_rule: string | null;
  notes: string;
  status: 'pending' | 'done' | 'skipped';
  is_demo: boolean;
}

export interface TimeBlock {
  id: string;
  local_date: string;
  start_min: number;
  end_min: number;
  category: BlockCategory;
  title: string;
  protected: boolean;
  task_id: string | null;
  commitment_id: string | null;
  completed?: boolean;
  is_demo: boolean;
}

export interface OverlapSuggestion {
  start_min: number;
  end_min: number;
  label: string;
}

export interface FocusSession {
  id: string;
  task_id: string | null;
  label: string;
  started_at_utc: string;
  paused_at_utc: string | null;
  paused_accumulated_sec: number;
  target_sec: number;
  status: 'running' | 'paused' | 'completed' | 'cancelled';
  elapsed_sec: number;
  remaining_sec: number;
}

export interface Distraction {
  id: string;
  session_id: string | null;
  text: string;
  created_at: string;
  promoted_task_id: string | null;
}

export interface Habit {
  id: string;
  title: string;
  target_min: number;
  grace_days_per_week: number;
  active: boolean;
  is_demo: boolean;
}

export interface HabitLog {
  id: string;
  habit_id: string;
  local_date: string;
  status: HabitLogStatus;
}

export interface DailyCheckin {
  local_date: string;
  main_outcome: string;
  why: string;
  definition_of_done: string;
  likely_obstacle: string;
  if_then_plan: string;
  office_shutdown_done: boolean;
  evening_review_done: boolean;
  evening_wins: string;
  evening_carry_note: string;
  hydration_glasses?: number;
  mood?: MoodLevel | null;
}

export interface HabitsWeekPayload {
  week_start: string;
  week_end: string;
  dates: string[];
  habits: Habit[];
  logs: Record<string, Record<string, HabitLogStatus>>;
}

export interface RolloverItem {
  task_id: string;
  title: string;
  pillar: Pillar;
  scheduled_date: string;
  postpone_count: number;
  estimated_min: number;
}

export interface FrictionItem {
  task_id: string;
  title: string;
  pillar: Pillar;
  postpone_count: number;
  delay_reason: string | null;
  estimated_min: number;
}

export interface PendingAction {
  action_id: string;
  kind: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'applied' | 'dismissed';
  result: Record<string, unknown> | null;
  created_at: string;
}

export interface TodayPayload {
  local_date: string;
  settings: DayPilotSettings;
  sleep: SleepEvaluation;
  creator_capacity: CreatorCapacity;
  checkin: DailyCheckin;
  top3: Task[];
  tasks: Task[];
  backlog: Task[];
  rollover: RolloverItem[];
  blocks: TimeBlock[];
  commitments: Commitment[];
  focus: FocusSession | null;
  distractions: Distraction[];
  habits: Habit[];
  habit_logs_today: HabitLog[];
  friction: FrictionItem[];
}

export interface Channel {
  id: string;
  slug: string;
  name: string;
  description: string;
  wip_limit: number;
  enforce_text_free_visuals: boolean;
  weekly_short_target: number;
  biweekly_long_target: number;
}

export interface VideoProject {
  id: string;
  channel_id: string;
  title: string;
  format: 'short' | 'long';
  stage: VideoStage;
  effort: number;
  impact: number;
  source_url: string;
  validated: boolean;
  text_free_verified: boolean;
  asset_license_notes: string;
  target_publish_date: string | null;
  notes: string;
  is_demo: boolean;
}

export interface GoalMilestone {
  id: string;
  goal_id: string;
  title: string;
  done: boolean;
  due_date: string | null;
}

export interface Goal {
  id: string;
  area: GoalArea;
  title: string;
  metric_label: string;
  metric_current: number;
  metric_target: number;
  target_date: string | null;
  status: 'active' | 'completed' | 'paused';
  cover_image?: string | null;
  milestones: GoalMilestone[];
  progress_pct: number;
}

export interface LearningItem {
  id: string;
  topic: string;
  source: string;
  status: 'queued' | 'active' | 'completed';
  notes: string;
}

export interface EnergyLog {
  local_date: string;
  morning_energy: number | null;
  evening_energy: number | null;
  bedtime_hhmm: string | null;
  wake_hhmm: string | null;
  sleep_min_actual: number | null;
  notes: string;
}

export interface IndicatorMetric {
  key: 'execution' | 'focus' | 'consistency' | 'balance' | 'recovery';
  label: string;
  value: number | null;
  unit: string;
  sample_size: number;
  date_range: string;
  summary: string;
  insufficient_data: boolean;
  details: Record<string, unknown>;
}

export interface InsightsPayload {
  date_from: string;
  date_to: string;
  indicators: IndicatorMetric[];
  friction: FrictionItem[];
  energy_series: EnergyLog[];
}

export interface ReminderJob {
  id: string;
  idempotency_key: string;
  title: string;
  body: string;
  scheduled_for_utc: string;
  status: 'pending' | 'delivered' | 'acked' | 'suppressed_quiet';
  attempts: number;
  delivered_at: string | null;
}

export interface BackupLog {
  id: string;
  backup_path: string;
  size_bytes: number;
  verified: boolean;
  created_at: string;
}

export interface CalendarVideoDeadline {
  id: string;
  channel_id: string;
  title: string;
  format: 'short' | 'long';
  stage: VideoStage;
  target_publish_date: string;
}

export interface CalendarMilestoneItem {
  id: string;
  goal_id: string;
  goal_title: string;
  area: GoalArea;
  title: string;
  due_date: string;
  done: boolean;
}

export interface CalendarDayPayload {
  local_date: string;
  blocks: TimeBlock[];
  tasks: Task[];
  commitments: Commitment[];
  video_deadlines: CalendarVideoDeadline[];
  milestones: CalendarMilestoneItem[];
  free_slots: OverlapSuggestion[];
  stats: {
    blocks_count: number;
    tasks_total: number;
    tasks_done: number;
    commitments_pending: number;
  };
}

export interface CalendarRangeResponse {
  start_date: string;
  end_date: string;
  days: CalendarDayPayload[];
}

export interface ProposedPlanBlock {
  local_date: string;
  start_min: number;
  end_min: number;
  category: BlockCategory;
  title: string;
  protected: boolean;
  task_id?: string | null;
}

export interface ProposedPlanTask {
  title: string;
  pillar: Pillar;
  priority_tier: PriorityTier;
  is_frog: boolean;
  energy_required: EnergyLevel;
  estimated_min: number;
  scheduled_date?: string | null;
}

export interface ProposedDayPlan {
  local_date: string;
  rationale: string;
  blocks: ProposedPlanBlock[];
  new_tasks: ProposedPlanTask[];
  task_updates: Array<{
    task_id: string;
    scheduled_date?: string | null;
    priority_tier?: PriorityTier | null;
    is_frog?: boolean | null;
    status?: TaskStatus | null;
  }>;
  skipped_conflicts: string[];
}

export interface CoachChatMessage {
  id: string;
  persona: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export class DayPilotApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function dpFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const hasBody = init.body !== undefined;
  const headers = authHeaders(
    hasBody ? { 'Content-Type': 'application/json' } : {},
  );
  const res = await fetch(`${getBase()}/v1/daypilot${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    let detail: unknown = null;
    let msg = `DayPilot request failed (${res.status})`;
    try {
      const data = await res.json();
      detail = data?.detail ?? data;
      if (typeof detail === 'string') msg = detail;
      else if (detail && typeof detail === 'object' && 'message' in detail) {
        msg = String((detail as { message: unknown }).message);
      }
    } catch {
      /* ignore parse error */
    }
    throw new DayPilotApiError(res.status, msg, detail);
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new DayPilotApiError(
      503,
      'DayPilot API returned HTML instead of JSON — an older Ultron backend server is still running on port 8000. Restart the backend server and click Retry.',
    );
  }
  return res.json() as Promise<T>;
}

export function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Timestamp-derived live remaining seconds (survives page refresh & sleep). */
export function computeLiveFocusSeconds(
  focus: FocusSession,
  nowMs: number = Date.now(),
): { elapsedSec: number; remainingSec: number } {
  const startedMs = Date.parse(focus.started_at_utc);
  if (Number.isNaN(startedMs)) {
    return { elapsedSec: focus.elapsed_sec, remainingSec: focus.remaining_sec };
  }
  const refMs =
    focus.status === 'running'
      ? nowMs
      : focus.paused_at_utc
        ? Date.parse(focus.paused_at_utc)
        : nowMs;
  const elapsedSec = Math.max(
    0,
    Math.floor((refMs - startedMs) / 1000) - focus.paused_accumulated_sec,
  );
  const remainingSec = Math.max(0, focus.target_sec - elapsedSec);
  return { elapsedSec, remainingSec };
}

export function formatSecMMSS(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatMinHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(1440, min));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const daypilotApi = {
  getToday: (localDate?: string) =>
    dpFetch<TodayPayload>(localDate ? `/today?local_date=${encodeURIComponent(localDate)}` : '/today'),

  createTask: (body: {
    title: string;
    notes?: string;
    pillar: Pillar;
    priority_tier?: PriorityTier;
    is_frog?: boolean;
    energy_required?: EnergyLevel;
    estimated_min?: number;
    scheduled_date?: string | null;
    goal_id?: string | null;
  }) => dpFetch<{ task: Task }>('/tasks', { method: 'POST', body: JSON.stringify(body) }),

  updateTask: (
    taskId: string,
    patch: Partial<{
      title: string;
      notes: string;
      pillar: Pillar;
      priority_tier: PriorityTier;
      is_frog: boolean;
      status: TaskStatus;
      scheduled_date: string | null;
      postpone: boolean;
      delay_reason: string;
    }>,
  ) =>
    dpFetch<{ task: Task }>(`/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteTask: (taskId: string) =>
    dpFetch<{ deleted: boolean }>(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' }),

  createBlock: (body: {
    local_date: string;
    start_min: number;
    end_min: number;
    category: BlockCategory;
    title: string;
    protected?: boolean;
    task_id?: string | null;
    commitment_id?: string | null;
  }) => dpFetch<{ block: TimeBlock }>('/blocks', { method: 'POST', body: JSON.stringify(body) }),

  deleteBlock: (blockId: string) =>
    dpFetch<{ deleted: boolean }>(`/blocks/${encodeURIComponent(blockId)}`, { method: 'DELETE' }),

  getFocus: () => dpFetch<{ focus: FocusSession | null; distractions: Distraction[] }>('/focus'),

  startFocus: (body: { label: string; target_min: number; task_id?: string | null }) =>
    dpFetch<{ focus: FocusSession }>('/focus/start', { method: 'POST', body: JSON.stringify(body) }),

  actionFocus: (action: 'pause' | 'resume' | 'complete' | 'cancel', session_id?: string) =>
    dpFetch<{ focus: FocusSession }>('/focus/action', {
      method: 'POST',
      body: JSON.stringify({ action, session_id }),
    }),

  addDistraction: (text: string, session_id?: string | null) =>
    dpFetch<{ distraction: Distraction }>('/focus/distractions', {
      method: 'POST',
      body: JSON.stringify({ text, session_id: session_id ?? null }),
    }),

  promoteDistraction: (distractionId: string, pillar: Pillar = 'life') =>
    dpFetch<{ task: Task }>(
      `/focus/distractions/${encodeURIComponent(distractionId)}/promote?pillar=${encodeURIComponent(pillar)}`,
      { method: 'POST' },
    ),

  getCheckins: (startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return dpFetch<{ checkins: DailyCheckin[] }>(qs ? `/checkins?${qs}` : '/checkins');
  },

  upsertCheckin: (body: DailyCheckin) =>
    dpFetch<{ checkin: DailyCheckin }>('/checkins', { method: 'POST', body: JSON.stringify(body) }),

  logHabit: (habit_id: string, local_date: string, status: HabitLogStatus) =>
    dpFetch<{ log: HabitLog }>('/habits/log', {
      method: 'POST',
      body: JSON.stringify({ habit_id, local_date, status }),
    }),

  deleteHabitLog: (habit_id: string, local_date: string) =>
    dpFetch<{ deleted: boolean; habit_id: string; local_date: string }>(
      `/habits/${encodeURIComponent(habit_id)}/log?local_date=${encodeURIComponent(local_date)}`,
      { method: 'DELETE' },
    ),

  getHabitsWeek: (date?: string) =>
    dpFetch<HabitsWeekPayload>(
      date ? `/habits/week?date=${encodeURIComponent(date)}` : '/habits/week',
    ),

  updateWellness: (body: {
    local_date?: string;
    hydration_glasses?: number;
    hydration_delta?: number;
    mood?: MoodLevel | null;
    clear_mood?: boolean;
  }) =>
    dpFetch<{ checkin: DailyCheckin }>('/wellness', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  createHabit: (title: string, target_min = 15) =>
    dpFetch<{ habit: Habit }>('/habits', {
      method: 'POST',
      body: JSON.stringify({ title, target_min }),
    }),

  deleteHabit: (habit_id: string) =>
    dpFetch<{ deleted: boolean; habit_id: string }>(
      `/habits/${encodeURIComponent(habit_id)}`,
      { method: 'DELETE' },
    ),

  upsertEnergy: (body: EnergyLog) =>
    dpFetch<{ energy: EnergyLog }>('/energy', { method: 'POST', body: JSON.stringify(body) }),

  getSleepWeek: (date?: string) =>
    dpFetch<{
      week_start: string;
      week_end: string;
      dates: string[];
      logs: Record<string, number>;
      target_min: number;
    }>(date ? `/sleep/week?date=${encodeURIComponent(date)}` : '/sleep/week'),

  getYoutube: () => dpFetch<{ channels: Channel[]; projects: VideoProject[] }>('/youtube'),

  createVideo: (body: {
    channel_id: string;
    title: string;
    format: 'short' | 'long';
    stage: VideoStage;
    effort: number;
    impact: number;
    source_url?: string;
    notes?: string;
    force_wip?: boolean;
  }) => dpFetch<{ project: VideoProject }>('/youtube', { method: 'POST', body: JSON.stringify(body) }),

  updateVideo: (
    projectId: string,
    patch: Partial<VideoProject> & { force_wip?: boolean },
  ) =>
    dpFetch<{ project: VideoProject }>(`/youtube/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteVideo: (projectId: string) =>
    dpFetch<{ deleted: boolean }>(`/youtube/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    }),

  updateChannel: (
    channelId: string,
    patch: Partial<Pick<Channel, 'wip_limit' | 'enforce_text_free_visuals' | 'weekly_short_target' | 'biweekly_long_target'>>,
  ) =>
    dpFetch<{ channel: Channel }>(`/youtube/channels/${encodeURIComponent(channelId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  pushVideoStep: (projectId: string) =>
    dpFetch<{ task: Task }>(`/youtube/${encodeURIComponent(projectId)}/push-step`, {
      method: 'POST',
    }),

  getGoals: () => dpFetch<{ goals: Goal[]; learning: LearningItem[] }>('/goals'),

  createGoal: (body: {
    area: GoalArea;
    title: string;
    metric_label?: string;
    metric_target?: number;
    target_date?: string | null;
    cover_image?: string | null;
    milestones?: string[];
  }) => dpFetch<{ goal: Goal }>('/goals', { method: 'POST', body: JSON.stringify(body) }),

  toggleMilestone: (milestoneId: string, done: boolean) =>
    dpFetch<{ milestone: GoalMilestone }>(`/goals/milestones/${encodeURIComponent(milestoneId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ done }),
    }),

  updateGoal: (
    goalId: string,
    patch: Partial<
      Pick<Goal, 'title' | 'metric_current' | 'metric_target' | 'target_date' | 'status' | 'cover_image'>
    >,
  ) =>
    dpFetch<{ goal: Goal }>(`/goals/${encodeURIComponent(goalId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteGoal: (goalId: string) =>
    dpFetch<{ deleted: boolean }>(`/goals/${encodeURIComponent(goalId)}`, { method: 'DELETE' }),

  createLearning: (body: { topic: string; source?: string; status?: 'queued' | 'active' | 'completed' }) =>
    dpFetch<{ learning: LearningItem }>('/learning', { method: 'POST', body: JSON.stringify(body) }),

  updateLearning: (
    itemId: string,
    patch: Partial<Pick<LearningItem, 'topic' | 'source' | 'status' | 'notes'>>,
  ) =>
    dpFetch<{ learning: LearningItem }>(`/learning/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteLearning: (itemId: string) =>
    dpFetch<{ deleted: boolean }>(`/learning/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),

  getCommitments: () => dpFetch<{ commitments: Commitment[] }>('/commitments'),

  createCommitment: (body: {
    title: string;
    category: CommitmentCategory;
    due_date?: string | null;
    recurrence_rule?: string | null;
    notes?: string;
  }) => dpFetch<{ commitment: Commitment }>('/commitments', { method: 'POST', body: JSON.stringify(body) }),

  updateCommitment: (commitmentId: string, patch: Partial<Commitment>) =>
    dpFetch<{ commitment: Commitment }>(`/commitments/${encodeURIComponent(commitmentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getInsights: (days = 28, excludeCareer = false) =>
    dpFetch<InsightsPayload>(`/insights?days=${days}&exclude_career=${excludeCareer ? 'true' : 'false'}`),

  getSettings: () => dpFetch<{ settings: DayPilotSettings; sleep: SleepEvaluation }>('/settings'),

  patchSettings: (patch: Partial<DayPilotSettings>) =>
    dpFetch<{ settings: DayPilotSettings; sleep: SleepEvaluation }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  toggleDemo: (enabled: boolean) =>
    dpFetch<{ enabled: boolean }>('/demo', { method: 'POST', body: JSON.stringify({ enabled }) }),

  applyAction: (action_id: string) =>
    dpFetch<{ action: PendingAction }>('/actions/apply', {
      method: 'POST',
      body: JSON.stringify({ action_id }),
    }),

  dismissAction: (action_id: string) =>
    dpFetch<{ action: PendingAction }>(`/actions/${encodeURIComponent(action_id)}/dismiss`, {
      method: 'POST',
    }),

  undoLastAction: () =>
    dpFetch<{ undone: boolean; summary?: string }>('/undo', {
      method: 'POST',
    }),

  getCoachHistory: (limit = 40) =>
    dpFetch<{ messages: CoachChatMessage[] }>(`/coach/history?limit=${limit}`),

  clearCoachHistory: () => dpFetch<{ cleared: number }>('/coach/history', { method: 'DELETE' }),

  runCoach: (body: { prompt?: string; playbook?: string; persona?: string }) =>
    dpFetch<{
      persona: string;
      persona_name?: string;
      message: string;
      reply?: string;
      next_action?: Task | null;
      actions: PendingAction[];
      proposed_actions?: PendingAction[];
      proposed_plan?: ProposedDayPlan | null;
      ai_mode_used?: AIMode;
      fallback_used?: boolean;
      fallback_reason?: string;
    }>('/coach', { method: 'POST', body: JSON.stringify(body) }),

  applyDayPlan: (body: {
    action_id: string;
    selected_block_indices?: number[];
    selected_task_indices?: number[];
    selected_update_indices?: number[];
  }) =>
    dpFetch<{
      action_id: string;
      already_applied: boolean;
      result: {
        local_date: string;
        created_blocks: TimeBlock[];
        created_tasks: Task[];
        updated_tasks: Task[];
      };
    }>('/actions/apply-plan', { method: 'POST', body: JSON.stringify(body) }),

  updateBlock: (
    blockId: string,
    patch: Partial<{
      local_date: string;
      start_min: number;
      end_min: number;
      category: BlockCategory;
      title: string;
      protected: boolean;
      task_id: string | null;
      commitment_id: string | null;
      completed: boolean;
    }>,
  ) =>
    dpFetch<{ block: TimeBlock }>(`/blocks/${encodeURIComponent(blockId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getCalendar: (startDate: string, endDate: string) =>
    dpFetch<CalendarRangeResponse>(
      `/calendar?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`,
    ),

  applyCalendarTemplate: (body: {
    template: 'weekday' | 'weekend';
    start_date: string;
    days?: number;
  }) =>
    dpFetch<{
      template: string;
      created: TimeBlock[];
      skipped_conflicts: string[];
    }>('/calendar/apply-template', { method: 'POST', body: JSON.stringify(body) }),

  cloneYesterday: (body: { target_date: string; include_protected?: boolean }) =>
    dpFetch<{
      source_date: string;
      target_date: string;
      created: TimeBlock[];
      skipped: string[];
    }>('/calendar/clone-yesterday', { method: 'POST', body: JSON.stringify(body) }),

  exportIcsUrl: (startDate: string, endDate: string, includeOffice = false) =>
    `${getBase()}/v1/daypilot/calendar/export.ics?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}&include_office=${includeOffice ? 'true' : 'false'}`,

  downloadIcs: async (startDate: string, endDate: string, includeOffice = false) => {
    const url = `${getBase()}/v1/daypilot/calendar/export.ics?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}&include_office=${includeOffice ? 'true' : 'false'}`;
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) {
      throw new DayPilotApiError(res.status, `Failed to export .ics (${res.status})`);
    }
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `daypilot-${startDate}-to-${endDate}.ics`;
    a.click();
    URL.revokeObjectURL(objUrl);
  },

  importIcs: (ics_content: string) =>
    dpFetch<{
      imported_count: number;
      updated_count: number;
      skipped: string[];
    }>('/calendar/import-ics', {
      method: 'POST',
      body: JSON.stringify({ ics_content }),
    }),

  getReminderHistory: () => dpFetch<{ reminders: ReminderJob[] }>('/reminders'),

  getDueReminders: () => dpFetch<{ reminders: ReminderJob[]; quiet_hours: boolean }>('/reminders/due'),

  ackReminder: (id: string) =>
    dpFetch<{ reminder: ReminderJob }>(`/reminders/${encodeURIComponent(id)}/ack`, { method: 'POST' }),

  createBackup: () => dpFetch<{ backup: BackupLog }>('/backup/run', { method: 'POST' }),

  verifyBackup: () => dpFetch<{ verified: boolean; row_counts: Record<string, number>; backup_path: string }>('/backup/verify', { method: 'POST' }),

  restoreBackup: () => dpFetch<{ restored: boolean; row_counts: Record<string, number>; backup_path: string }>('/backup/restore', { method: 'POST' }),

  getBackupLogs: () => dpFetch<{ backups: BackupLog[] }>('/backup/logs'),

  exportData: (format: 'json' | 'markdown' | 'encrypted', passphrase?: string) =>
    dpFetch<{ format: string; filename: string; content: string }>('/backup/export', {
      method: 'POST',
      body: JSON.stringify({ format, passphrase }),
    }),

  // Plan 18 endpoints
  getDebriefSnapshot: (localDate?: string) =>
    dpFetch<DebriefSnapshot>(
      localDate ? `/debrief/snapshot?local_date=${encodeURIComponent(localDate)}` : '/debrief/snapshot',
    ),

  completeDebrief: (body: {
    local_date?: string;
    completed_task_ids?: string[];
    rollover_all_unfinished?: boolean;
    evening_wins?: string;
    evening_carry_note?: string;
    draft_tomorrow_plan?: boolean;
  }) =>
    dpFetch<{
      ok: boolean;
      summary: string;
      tomorrow_action?: { action_id: string; action_type: string; title: string; summary: string } | null;
    }>('/debrief/complete', { method: 'POST', body: JSON.stringify(body) }),

  getNudges: (localDate?: string) =>
    dpFetch<{ local_date: string; quiet_hours: boolean; nudges: DayPilotNudge[] }>(
      localDate ? `/nudges?local_date=${encodeURIComponent(localDate)}` : '/nudges',
    ),

  rebalanceToday: (localDate?: string) =>
    dpFetch<{
      ok: boolean;
      action_id: string | null;
      action_type?: string;
      summary: string;
    }>(localDate ? `/rebalance?local_date=${encodeURIComponent(localDate)}` : '/rebalance', {
      method: 'POST',
    }),

  generateYouTubePipeline: (body: {
    title: string;
    channel_key?: 'ai' | 'ent';
    target_date?: string;
    script_min?: number;
    record_min?: number;
    edit_min?: number;
  }) =>
    dpFetch<YouTubePipelineResponse>('/youtube/ai-pipeline', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getWeeklyReview: (endDate?: string) =>
    dpFetch<WeeklyReviewData>(
      endDate ? `/weekly-review?end_date=${encodeURIComponent(endDate)}` : '/weekly-review',
    ),

  getMorningBrief: () => dpFetch<UnifiedMorningBrief>('/morning-brief'),

  getDueBriefing: () =>
    dpFetch<{ briefing: DueBriefingItem | null }>('/briefing/due'),

  ackBriefing: (
    briefingId: string,
    body: {
      status: 'spoken' | 'snoozed' | 'dismissed';
      snooze_min?: number;
      kind?: string;
      ref_key?: string;
    },
  ) =>
    dpFetch<{ acked: boolean; id: string; status: string }>(
      `/briefing/${encodeURIComponent(briefingId)}/ack`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  applyMondayCarryover: (task_ids: string[], target_date?: string) =>
    dpFetch<{ ok: boolean; target_date: string; moved_count: number }>('/weekly-review/carryover', {
      method: 'POST',
      body: JSON.stringify({ task_ids, target_date }),
    }),

  getExternalSyncStatus: (source = 'google') =>
    dpFetch<{
      source: string;
      connected: boolean;
      mapped_events: number;
      sync_token: string | null;
      conflict_policy: string;
      last_sync_utc: string | null;
      last_error: string | null;
    }>(`/sync/status?source=${encodeURIComponent(source)}`),

  saveExternalIcsUrl: (body: {
    url: string;
    source?: string;
    conflict_policy?: 'external_wins_meetings' | 'local_wins';
  }) =>
    dpFetch<{ ok: boolean; feed_url: string }>('/sync/ics-url', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  runExternalSync: (body: {
    source?: string;
    url?: string;
    conflict_policy?: 'external_wins_meetings' | 'local_wins';
    include_office_outbound?: boolean;
  }) =>
    dpFetch<{
      created: number;
      updated: number;
      deleted: number;
      conflicts: number;
      outbound_eligible_count: number;
      career_restricted_excluded: boolean;
    }>('/sync/run', { method: 'POST', body: JSON.stringify(body) }),
};

export interface DebriefSnapshot {
  local_date: string;
  tomorrow_date: string;
  completed_count: number;
  unfinished_count: number;
  planned_min: number;
  active_focus_label: string | null;
  completed_tasks: Array<{ id: string; title: string; pillar: string; status: string }>;
  unfinished_tasks: Array<{ id: string; title: string; pillar: string; status: string }>;
  checkin: {
    evening_review_done: boolean;
    evening_wins: string;
    evening_carry_note: string;
    main_outcome: string;
  };
}

export interface DayPilotNudge {
  id: string;
  kind: 'block_overrun' | 'rollover_pileup' | 'creator_over_ceiling';
  severity: 'low' | 'medium' | 'high';
  title: string;
  detail: string;
  action_label: string;
}

export interface YouTubePipelineResponse {
  ok: boolean;
  title: string;
  channel_key: string;
  project_id: string | null;
  hooks: string[];
  outline_beats: string[];
  proposed_blocks: Array<{
    local_date: string;
    start_min: number;
    end_min: number;
    title: string;
  }>;
  action_id: string | null;
  summary: string;
}

export interface WeeklyReviewData {
  start_date: string;
  end_date: string;
  next_monday: string;
  deep_work_hours: number;
  office_hours: number;
  youtube_hours: number;
  life_hours: number;
  tasks_completed: number;
  tasks_postponed: number;
  completion_rate_pct: number;
  videos_shipped: number;
  videos_in_progress: number;
  habit_completion_pct: number;
  top_streak_habit: string | null;
  top_bottleneck: string;
  monday_carryover_candidates: Array<{
    id: string;
    title: string;
    pillar: string;
    priority_tier: string;
    postpone_count: number;
  }>;
  spoken_summary: string;
}

export interface UnifiedMorningBrief {
  local_date: string;
  greeting: string;
  date_label: string;
  top_action: string | null;
  meetings: Array<{
    id: string;
    title: string;
    start_min: number;
    end_min: number;
    time_label: string;
    pillar: string;
    source: string;
  }>;
  focus_blocks: Array<{
    id: string;
    title: string;
    start_min: number;
    end_min: number;
    time_label: string;
    pillar: string;
    source: string;
  }>;
  open_tasks_count: number;
  completed_tasks_count: number;
  spoken: string;
}

export interface DueBriefingItem {
  id: string;
  kind: 'morning' | 'sprint_end' | 'eod' | 'hydration' | 'wind_down' | string;
  ref_key: string;
  persona_id: string;
  spoken_text: string;
  summary_md: string;
}
