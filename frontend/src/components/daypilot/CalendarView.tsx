import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  DayPilotApiError,
  formatMinHHMM,
  parseHHMM,
  type BlockCategory,
  type CalendarDayPayload,
  type CalendarRangeResponse,
  type Task,
  type TimeBlock,
} from '../../lib/daypilotApi';
import { WeeklyAgendaView } from './weekbook/WeeklyAgendaView';

type CalMode = 'month' | 'week' | 'agenda' | 'day';

const CAT_COLORS: Record<BlockCategory, { border: string; bg: string; badge: string }> = {
  office: { border: '#3b82f6', bg: 'rgba(59,130,246,0.14)', badge: '#60a5fa' },
  youtube: { border: '#ec4899', bg: 'rgba(236,72,153,0.14)', badge: '#f472b6' },
  life: { border: '#10b981', bg: 'rgba(16,185,129,0.14)', badge: '#34d399' },
  commitment: { border: '#f59e0b', bg: 'rgba(245,158,11,0.14)', badge: '#fbbf24' },
  anchor: { border: '#64748b', bg: 'rgba(100,116,139,0.16)', badge: '#94a3b8' },
  buffer: { border: '#8b5cf6', bg: 'rgba(139,92,246,0.14)', badge: '#a78bfa' },
};

const QUICK_PRESETS: Array<{ label: string; title: string; cat: BlockCategory; dur: number }> = [
  { label: 'Innodata 90m', title: 'Innodata Deep Work', cat: 'office', dur: 90 },
  { label: 'AI YT 45m', title: '[AI YT] Script Sprint', cat: 'youtube', dur: 45 },
  { label: 'Ent YT 60m', title: '[Ent YT] Edit Pass', cat: 'youtube', dur: 60 },
  { label: 'Bills/Admin 15m', title: 'Quick Admin & Bills', cat: 'commitment', dur: 15 },
  { label: 'Walk/Reset 30m', title: 'Walk & Recovery Reset', cat: 'life', dur: 30 },
];

const HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 06:00..23:00
const GRID_START_MIN = 6 * 60;
const GRID_END_MIN = 23 * 60;
const HOUR_PX = 52;

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return isoDate(d);
}

export function startOfWeekMon(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return isoDate(d);
}

export function monthGridRange(dateStr: string): { start: string; end: string } {
  const d = new Date(`${dateStr}T00:00:00`);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const start = startOfWeekMon(isoDate(first));
  const endDay = last.getDay();
  const padEnd = endDay === 0 ? 0 : 7 - endDay;
  const end = addDays(isoDate(last), padEnd);
  return { start, end };
}

interface CalendarViewProps {
  todayDate: string;
  selectedDate?: string;
  onSelectDate?: (dateStr: string) => void;
  onDataChanged: () => void;
  onAskAiForDate?: (dateStr: string) => void;
}

export function CalendarView({
  todayDate,
  selectedDate: externalSelectedDate,
  onSelectDate,
  onDataChanged,
  onAskAiForDate,
}: CalendarViewProps) {
  const [mode, setMode] = useState<CalMode>('week');
  const [cursorDate, setCursorDate] = useState<string>(externalSelectedDate ?? todayDate);
  const [selectedDate, setSelectedDateState] = useState<string>(externalSelectedDate ?? todayDate);

  const setSelectedDate = useCallback(
    (d: string) => {
      setSelectedDateState(d);
      onSelectDate?.(d);
    },
    [onSelectDate],
  );

  useEffect(() => {
    if (externalSelectedDate) {
      setSelectedDateState(externalSelectedDate);
      setCursorDate(externalSelectedDate);
    }
  }, [externalSelectedDate]);
  const [calData, setCalData] = useState<CalendarRangeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [includeOfficeIcs, setIncludeOfficeIcs] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Block create/edit modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<TimeBlock | null>(null);
  const [edDate, setEdDate] = useState(todayDate);
  const [edTitle, setEdTitle] = useState('');
  const [edStart, setEdStart] = useState('18:45');
  const [edEnd, setEdEnd] = useState('19:30');
  const [edCat, setEdCat] = useState<BlockCategory>('youtube');
  const [edProtected, setEdProtected] = useState(false);
  const [savingBlock, setSavingBlock] = useState(false);

  const range = useMemo(() => {
    if (mode === 'month') return monthGridRange(cursorDate);
    if (mode === 'week' || mode === 'agenda') {
      const s = startOfWeekMon(cursorDate);
      return { start: s, end: addDays(s, 6) };
    }
    return { start: cursorDate, end: cursorDate };
  }, [mode, cursorDate]);

  const loadRange = useCallback(async () => {
    setLoading(true);
    try {
      const res = await daypilotApi.getCalendar(range.start, range.end);
      setCalData(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load calendar');
    } finally {
      setLoading(false);
    }
  }, [range.start, range.end]);

  useEffect(() => {
    void loadRange();
  }, [loadRange]);

  const dayMap = useMemo(() => {
    const m = new Map<string, CalendarDayPayload>();
    for (const d of calData?.days ?? []) m.set(d.local_date, d);
    return m;
  }, [calData]);

  const selectedDay = dayMap.get(selectedDate) ?? calData?.days[0] ?? null;

  const shiftCursor = (dir: -1 | 1) => {
    if (mode === 'month') {
      const d = new Date(`${cursorDate}T00:00:00`);
      d.setMonth(d.getMonth() + dir);
      const next = isoDate(d);
      setCursorDate(next);
      setSelectedDate(next);
    } else if (mode === 'week' || mode === 'agenda') {
      const next = addDays(cursorDate, dir * 7);
      setCursorDate(next);
      setSelectedDate(next);
    } else {
      const next = addDays(cursorDate, dir);
      setCursorDate(next);
      setSelectedDate(next);
    }
  };

  const openCreateModal = (dateStr: string, startMin?: number, durMin = 45) => {
    setEditingBlock(null);
    setEdDate(dateStr);
    const sMin = startMin ?? 18 * 60 + 45;
    const eMin = Math.min(sMin + durMin, 23 * 60 + 45);
    setEdStart(formatMinHHMM(sMin));
    setEdEnd(formatMinHHMM(eMin));
    setEdTitle('');
    setEdCat('youtube');
    setEdProtected(false);
    setEditorOpen(true);
  };

  const openEditModal = (blk: TimeBlock) => {
    setEditingBlock(blk);
    setEdDate(blk.local_date);
    setEdTitle(blk.title);
    setEdStart(formatMinHHMM(blk.start_min));
    setEdEnd(formatMinHHMM(blk.end_min));
    setEdCat(blk.category);
    setEdProtected(blk.protected);
    setEditorOpen(true);
  };

  const handleSaveBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edTitle.trim()) return;
    setSavingBlock(true);
    try {
      const sMin = parseHHMM(edStart);
      const eMin = parseHHMM(edEnd);
      if (editingBlock) {
        await daypilotApi.updateBlock(editingBlock.id, {
          local_date: edDate,
          start_min: sMin,
          end_min: eMin,
          category: edCat,
          title: edTitle.trim(),
          protected: edProtected,
        });
        toast.success('Block updated');
      } else {
        await daypilotApi.createBlock({
          local_date: edDate,
          start_min: sMin,
          end_min: eMin,
          category: edCat,
          title: edTitle.trim(),
          protected: edProtected,
        });
        toast.success('Block scheduled');
      }
      setEditorOpen(false);
      await loadRange();
      onDataChanged();
    } catch (err) {
      if (err instanceof DayPilotApiError) {
        toast.error(err.message);
      } else {
        toast.error(err instanceof Error ? err.message : 'Save failed');
      }
    } finally {
      setSavingBlock(false);
    }
  };

  const handleDeleteBlock = async (blockId: string) => {
    try {
      await daypilotApi.deleteBlock(blockId);
      toast.success('Block removed');
      setEditorOpen(false);
      await loadRange();
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleApplyTemplate = async (template: 'weekday' | 'weekend', daysCount = 1) => {
    try {
      const res = await daypilotApi.applyCalendarTemplate({
        template,
        start_date: selectedDate,
        days: daysCount,
      });
      toast.success(
        `Applied ${template} blueprint: ${res.created.length} block(s) added${
          res.skipped_conflicts.length ? `, ${res.skipped_conflicts.length} skipped` : ''
        }.`,
      );
      await loadRange();
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Blueprint failed');
    }
  };

  const handleCloneYesterday = async () => {
    try {
      const res = await daypilotApi.cloneYesterday({ target_date: selectedDate });
      toast.success(`Cloned ${res.created.length} block(s) from ${res.source_date}`);
      await loadRange();
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Clone failed');
    }
  };

  const handlePlaceTaskInNextSlot = async (task: Task, day: CalendarDayPayload) => {
    const slot = day.free_slots[0];
    if (!slot) {
      toast.error('No free slot left on this date.');
      return;
    }
    const dur = Math.min(Math.max(task.estimated_min || 30, 15), slot.end_min - slot.start_min);
    try {
      await daypilotApi.createBlock({
        local_date: day.local_date,
        start_min: slot.start_min,
        end_min: slot.start_min + dur,
        category: task.pillar === 'office' ? 'office' : task.pillar === 'youtube' ? 'youtube' : 'life',
        title: task.title,
        task_id: task.id,
      });
      toast.success(`Scheduled '${task.title}' at ${formatMinHHMM(slot.start_min)}`);
      await loadRange();
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not schedule task');
    }
  };

  const handleImportIcsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await daypilotApi.importIcs(text);
      toast.success(`ICS import: ${res.imported_count} added, ${res.updated_count} updated.`);
      await loadRange();
      onDataChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ICS import failed');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowTopPx =
    nowMin >= GRID_START_MIN && nowMin <= GRID_END_MIN
      ? ((nowMin - GRID_START_MIN) / 60) * HOUR_PX
      : null;

  const headerLabel = useMemo(() => {
    const d = new Date(`${cursorDate}T00:00:00`);
    if (mode === 'month') {
      return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    if (mode === 'week' || mode === 'agenda') {
      return `${range.start} → ${range.end}`;
    }
    return d.toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }, [cursorDate, mode, range.start, range.end]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="dp-glass rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl p-0.5" style={{ background: 'var(--color-bg-tertiary)' }}>
            {(['month', 'week', 'agenda', 'day'] as CalMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className="px-3 py-1 rounded-lg text-xs font-medium capitalize cursor-pointer transition-transform active:scale-[0.98]"
                style={{
                  background: mode === m ? 'var(--color-accent)' : 'transparent',
                  color: mode === m ? '#fff' : 'var(--color-text-secondary)',
                }}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftCursor(-1)}
              className="p-1.5 rounded-lg cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              aria-label="Previous period"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setCursorDate(todayDate);
                setSelectedDate(todayDate);
              }}
              className="px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => shiftCursor(1)}
              className="p-1.5 rounded-lg cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              aria-label="Next period"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--color-text)' }}>
            {headerLabel}
          </span>
        </div>

        {/* 1-Click Blueprint & .ics Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleApplyTemplate('weekday', 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-transform active:scale-[0.98]"
            style={{ background: 'rgba(59,130,246,0.16)', color: '#60a5fa', border: '1px solid rgba(59,130,246,0.35)' }}
          >
            <Zap size={12} /> Weekday Blueprint
          </button>
          <button
            type="button"
            onClick={() => void handleApplyTemplate('weekend', 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-transform active:scale-[0.98]"
            style={{ background: 'rgba(16,185,129,0.16)', color: '#34d399', border: '1px solid rgba(16,185,129,0.35)' }}
          >
            <Sparkles size={12} /> Weekend Blueprint
          </button>
          <button
            type="button"
            onClick={() => void handleCloneYesterday()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
            style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
          >
            <Copy size={12} /> Clone Yesterday
          </button>
          <button
            type="button"
            onClick={() => openCreateModal(selectedDate)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            <Plus size={12} /> New Block
          </button>

          <label className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
            <input
              type="checkbox"
              checked={includeOfficeIcs}
              onChange={(e) => setIncludeOfficeIcs(e.target.checked)}
            />
            Office .ics
          </label>
          <button
            type="button"
            onClick={async () => {
              try {
                await daypilotApi.downloadIcs(range.start, range.end, includeOfficeIcs);
                toast.success('Exported .ics calendar file');
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Export .ics failed');
              }
            }}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
            style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
          >
            <Download size={12} /> .ics
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
            style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
          >
            <Upload size={12} /> Import
          </button>
          <input ref={fileRef} type="file" accept=".ics,text/calendar" className="hidden" onChange={handleImportIcsFile} />
        </div>
      </div>

      {loading && !calData ? (
        <div className="flex items-center justify-center py-16 gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <Loader2 size={16} className="animate-spin" /> Loading calendar...
        </div>
      ) : mode === 'agenda' ? (
        /* ── WEEKBOOK 7-COLUMN AGENDA VIEW ── */
        <WeeklyAgendaView
          days={calData?.days ?? []}
          todayDate={todayDate}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          onDataChanged={() => {
            void loadRange();
            onDataChanged();
          }}
        />
      ) : mode === 'month' ? (
        /* ── MONTH VIEW ── */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8 dp-glass rounded-2xl p-3">
            <div className="grid grid-cols-7 gap-1.5 mb-2 text-center text-[11px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((wd) => (
                <div key={wd} className="py-1">{wd}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {(calData?.days ?? []).map((day) => {
                const isToday = day.local_date === todayDate;
                const isSel = day.local_date === selectedDate;
                const dNum = Number(day.local_date.slice(8, 10));
                return (
                  <button
                    key={day.local_date}
                    type="button"
                    onClick={() => setSelectedDate(day.local_date)}
                    className="min-h-[96px] rounded-xl p-2 text-left flex flex-col gap-1 cursor-pointer transition-all"
                    style={{
                      background: isSel ? 'rgba(59,130,246,0.14)' : 'var(--color-bg-secondary)',
                      border: isSel
                        ? '1px solid var(--color-accent)'
                        : isToday
                          ? '1px solid rgba(16,185,129,0.6)'
                          : '1px solid var(--color-border)',
                    }}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className="text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md"
                        style={{
                          background: isToday ? 'var(--color-accent)' : 'transparent',
                          color: isToday ? '#fff' : 'var(--color-text)',
                        }}
                      >
                        {dNum}
                      </span>
                      {day.stats.tasks_total > 0 && (
                        <span className="text-[10px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                          {day.stats.tasks_done}/{day.stats.tasks_total}
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5 w-full overflow-hidden">
                      {day.blocks.slice(0, 2).map((b) => (
                        <div
                          key={b.id}
                          className="text-[10px] truncate px-1.5 py-0.5 rounded"
                          style={{
                            background: CAT_COLORS[b.category].bg,
                            borderLeft: `2px solid ${CAT_COLORS[b.category].border}`,
                            color: 'var(--color-text)',
                          }}
                        >
                          {formatMinHHMM(b.start_min)} {b.title}
                        </div>
                      ))}
                      {day.video_deadlines.slice(0, 1).map((v) => (
                        <div key={v.id} className="text-[10px] truncate px-1.5 py-0.5 rounded" style={{ background: 'rgba(236,72,153,0.2)', color: '#f472b6' }}>
                          🎬 {v.title}
                        </div>
                      ))}
                      {day.blocks.length > 2 && (
                        <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                          +{day.blocks.length - 2} more
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Side-Panel */}
          <div className="xl:col-span-4 dp-glass rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-bold tabular-nums" style={{ color: 'var(--color-text)' }}>
                  {selectedDate}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {selectedDay?.blocks.length ?? 0} blocks · {selectedDay?.tasks.length ?? 0} tasks
                </div>
              </div>
              <div className="flex gap-1.5">
                {onAskAiForDate && (
                  <button
                    type="button"
                    onClick={() => onAskAiForDate(selectedDate)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'rgba(139,92,246,0.2)', color: '#c4b5fd', border: '1px solid rgba(139,92,246,0.4)' }}
                  >
                    <Sparkles size={12} /> AI Plan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedDate)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                  style={{ background: 'var(--color-accent)', color: '#fff' }}
                >
                  <Plus size={12} /> Add
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
              {(selectedDay?.blocks ?? []).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => openEditModal(b)}
                  className="w-full text-left rounded-xl p-2.5 cursor-pointer flex items-center justify-between gap-2"
                  style={{
                    background: CAT_COLORS[b.category].bg,
                    borderLeft: `3px solid ${CAT_COLORS[b.category].border}`,
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                      {b.title}
                    </div>
                    <div className="text-[10px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                      {formatMinHHMM(b.start_min)} – {formatMinHHMM(b.end_min)} · {b.category}
                    </div>
                  </div>
                  {b.protected && <Shield size={12} style={{ color: 'var(--color-text-secondary)' }} />}
                </button>
              ))}
              {(selectedDay?.blocks.length ?? 0) === 0 && (
                <div className="text-xs py-6 text-center" style={{ color: 'var(--color-text-secondary)' }}>
                  No blocks scheduled yet. Click <strong>Weekday/Weekend Blueprint</strong> or <strong>+ Add</strong>.
                </div>
              )}
            </div>

            {(selectedDay?.commitments.length ?? 0) > 0 && (
              <div className="pt-2 border-t space-y-1" style={{ borderColor: 'var(--color-border)' }}>
                <div className="text-[11px] font-semibold" style={{ color: '#fbbf24' }}>Commitments</div>
                {selectedDay!.commitments.map((c) => (
                  <div key={c.id} className="text-xs" style={{ color: 'var(--color-text)' }}>• {c.title}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ── WEEK & DAY HOURLY TIME-GRID ── */
        <div className={`grid grid-cols-1 ${mode === 'day' ? 'xl:grid-cols-12' : ''} gap-4`}>
          <div className={`${mode === 'day' ? 'xl:col-span-8' : ''} dp-glass rounded-2xl p-3 overflow-x-auto`}>
            {/* Day Column Headers */}
            <div
              className="grid gap-1.5 mb-2"
              style={{ gridTemplateColumns: `56px repeat(${calData?.days.length || 1}, minmax(130px, 1fr))` }}
            >
              <div className="text-[10px] text-right pr-2 pt-2" style={{ color: 'var(--color-text-secondary)' }}>
                ALL-DAY
              </div>
              {(calData?.days ?? []).map((day) => {
                const isToday = day.local_date === todayDate;
                const offHours = day.blocks.filter(
                  (b) => b.start_min < GRID_START_MIN || b.end_min > GRID_END_MIN || b.title.startsWith('[All-Day]'),
                );
                return (
                  <div
                    key={day.local_date}
                    onClick={() => setSelectedDate(day.local_date)}
                    className="rounded-xl p-2 cursor-pointer space-y-1"
                    style={{
                      background: isToday ? 'rgba(59,130,246,0.16)' : 'var(--color-bg-secondary)',
                      border: isToday ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold tabular-nums" style={{ color: 'var(--color-text)' }}>
                        {new Date(`${day.local_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                      </span>
                      <span className="text-[10px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                        {day.blocks.length} blk
                      </span>
                    </div>
                    {/* Compact All-Day / Off-Hours / Deadline Tray */}
                    <div className="space-y-0.5">
                      {offHours.map((b) => (
                        <div
                          key={b.id}
                          onClick={(e) => { e.stopPropagation(); openEditModal(b); }}
                          className="text-[10px] truncate px-1.5 py-0.5 rounded"
                          style={{ background: CAT_COLORS[b.category].bg, color: 'var(--color-text)' }}
                        >
                          {b.title}
                        </div>
                      ))}
                      {day.video_deadlines.map((v) => (
                        <div key={v.id} className="text-[10px] truncate px-1.5 py-0.5 rounded" style={{ background: 'rgba(236,72,153,0.18)', color: '#f472b6' }}>
                          🎬 {v.title}
                        </div>
                      ))}
                      {day.milestones.map((m) => (
                        <div key={m.id} className="text-[10px] truncate px-1.5 py-0.5 rounded" style={{ background: 'rgba(16,185,129,0.18)', color: '#34d399' }}>
                          🎯 {m.title}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Hourly Grid Body */}
            <div
              className="grid gap-1.5 relative"
              style={{
                gridTemplateColumns: `56px repeat(${calData?.days.length || 1}, minmax(130px, 1fr))`,
                height: `${HOURS.length * HOUR_PX}px`,
              }}
            >
              {/* Time Labels Column */}
              <div className="relative">
                {HOURS.map((h, i) => (
                  <div
                    key={h}
                    className="absolute right-2 text-[10px] tabular-nums"
                    style={{ top: `${i * HOUR_PX - 6}px`, color: 'var(--color-text-secondary)' }}
                  >
                    {String(h).padStart(2, '0')}:00
                  </div>
                ))}
              </div>

              {/* Day Columns */}
              {(calData?.days ?? []).map((day) => {
                const isToday = day.local_date === todayDate;
                const gridBlocks = day.blocks.filter(
                  (b) => b.start_min >= GRID_START_MIN && b.end_min <= GRID_END_MIN && !b.title.startsWith('[All-Day]'),
                );
                return (
                  <div
                    key={day.local_date}
                    className="relative rounded-xl overflow-hidden"
                    style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                  >
                    {/* Clickable Hour Slots */}
                    {HOURS.map((h, i) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => openCreateModal(day.local_date, h * 60, 45)}
                        className="absolute left-0 right-0 border-t hover:bg-blue-500/5 transition-colors cursor-pointer"
                        style={{
                          top: `${i * HOUR_PX}px`,
                          height: `${HOUR_PX}px`,
                          borderColor: 'var(--color-border)',
                        }}
                        title={`Click to add block at ${String(h).padStart(2, '0')}:00`}
                      />
                    ))}

                    {/* Live Current Time Hairline */}
                    {isToday && nowTopPx !== null && (
                      <div
                        className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
                        style={{ top: `${nowTopPx}px` }}
                      >
                        <span className="w-2 h-2 rounded-full bg-rose-500 -ml-1" />
                        <div className="flex-1 h-[2px] bg-rose-500" />
                      </div>
                    )}

                    {/* Proportional Time Blocks */}
                    {gridBlocks.map((b) => {
                      const top = ((b.start_min - GRID_START_MIN) / 60) * HOUR_PX;
                      const rawH = ((b.end_min - b.start_min) / 60) * HOUR_PX;
                      const height = Math.max(rawH, 16);
                      const isCompact = rawH < 28;
                      const col = CAT_COLORS[b.category];
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={(e) => { e.stopPropagation(); openEditModal(b); }}
                          className={`absolute left-1 right-1 z-10 rounded-lg px-2 ${isCompact ? 'py-0.5 flex items-center' : 'py-1'} text-left overflow-hidden cursor-pointer shadow-sm transition-transform hover:scale-[1.01]`}
                          style={{
                            top: `${top + 1}px`,
                            height: `${Math.max(height - 2, 14)}px`,
                            background: col.bg,
                            borderLeft: `3px solid ${col.border}`,
                            borderTop: '1px solid rgba(255,255,255,0.08)',
                          }}
                        >
                          <div className={`${isCompact ? 'text-[10px] leading-none' : 'text-[11px]'} font-semibold truncate`} style={{ color: 'var(--color-text)' }}>
                            {b.title}
                          </div>
                          {height >= 34 && (
                            <div className="text-[10px] tabular-nums" style={{ color: 'var(--color-text-secondary)' }}>
                              {formatMinHHMM(b.start_min)}–{formatMinHHMM(b.end_min)}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Day View: Unscheduled Tasks & Free Slots Tray */}
          {mode === 'day' && selectedDay && (
            <div className="xl:col-span-4 dp-glass rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'var(--color-text)' }}>
                  <CalendarIcon size={15} style={{ color: 'var(--color-accent)' }} />
                  Day Planner Tray
                </div>
                {onAskAiForDate && (
                  <button
                    type="button"
                    onClick={() => onAskAiForDate(selectedDay.local_date)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'rgba(139,92,246,0.2)', color: '#c4b5fd' }}
                  >
                    <Sparkles size={12} /> AI Optimize
                  </button>
                )}
              </div>

              <div>
                <div className="text-[11px] font-semibold mb-1.5 flex items-center gap-1" style={{ color: 'var(--color-text-secondary)' }}>
                  <Clock size={12} /> Open Free Slots
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedDay.free_slots.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => openCreateModal(selectedDay.local_date, s.start_min, Math.min(45, s.end_min - s.start_min))}
                      className="text-[11px] px-2.5 py-1 rounded-lg tabular-nums cursor-pointer"
                      style={{ background: 'rgba(16,185,129,0.14)', color: '#34d399', border: '1px solid rgba(16,185,129,0.3)' }}
                    >
                      + {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold" style={{ color: 'var(--color-text-secondary)' }}>
                  Scheduled Tasks ({selectedDay.tasks.length})
                </div>
                {selectedDay.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl p-2.5 flex items-center justify-between gap-2"
                    style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate flex items-center gap-1" style={{ color: 'var(--color-text)' }}>
                        {t.status === 'done' && <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />}
                        {t.title}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                        {t.pillar} · {t.estimated_min}m
                      </div>
                    </div>
                    {t.status !== 'done' && (
                      <button
                        type="button"
                        onClick={() => void handlePlaceTaskInNextSlot(t, selectedDay)}
                        className="shrink-0 text-[10px] px-2 py-1 rounded-lg font-medium cursor-pointer"
                        style={{ background: 'var(--color-accent)', color: '#fff' }}
                      >
                        Place Free Slot
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pre-Filled Block Create / Edit Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}
          onClick={() => setEditorOpen(false)}
        >
          <form
            onSubmit={handleSaveBlock}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl p-5 space-y-4 shadow-2xl"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
                {editingBlock ? 'Edit Time Block' : 'Schedule Time Block'}
              </h3>
              <button type="button" onClick={() => setEditorOpen(false)} className="p-1 cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
                <X size={16} />
              </button>
            </div>

            {!editingBlock && (
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setEdTitle(p.title);
                      setEdCat(p.cat);
                      const s = parseHHMM(edStart);
                      setEdEnd(formatMinHHMM(Math.min(s + p.dur, 23 * 60 + 45)));
                    }}
                    className="text-[10px] px-2 py-1 rounded-lg cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                  >
                    ⚡ {p.label}
                  </button>
                ))}
              </div>
            )}

            <input
              type="text"
              value={edTitle}
              onChange={(e) => setEdTitle(e.target.value)}
              placeholder="Block title (e.g. [AI YT] Script Sprint)"
              required
              autoFocus
              className="w-full rounded-xl px-3 py-2 text-xs"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
            />

            <div className="grid grid-cols-3 gap-2">
              <input
                type="date"
                value={edDate}
                onChange={(e) => setEdDate(e.target.value)}
                className="rounded-xl px-2.5 py-2 text-xs tabular-nums"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                type="time"
                value={edStart}
                onChange={(e) => setEdStart(e.target.value)}
                className="rounded-xl px-2.5 py-2 text-xs tabular-nums"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <input
                type="time"
                value={edEnd}
                onChange={(e) => setEdEnd(e.target.value)}
                className="rounded-xl px-2.5 py-2 text-xs tabular-nums"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['office', 'youtube', 'life', 'commitment', 'anchor', 'buffer'] as BlockCategory[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setEdCat(c)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer"
                  style={{
                    background: edCat === c ? CAT_COLORS[c].border : 'var(--color-bg-tertiary)',
                    color: edCat === c ? '#fff' : 'var(--color-text-secondary)',
                  }}
                >
                  {c}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--color-text)' }}>
              <input type="checkbox" checked={edProtected} onChange={(e) => setEdProtected(e.target.checked)} />
              Protected block (prevent AI/templates from overlapping)
            </label>

            <div className="flex items-center justify-between pt-2">
              {editingBlock ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteBlock(editingBlock.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-400 cursor-pointer"
                  style={{ background: 'rgba(244,63,94,0.14)' }}
                >
                  <Trash2 size={13} /> Delete
                </button>
              ) : (
                <div />
              )}
              <button
                type="submit"
                disabled={savingBlock}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                style={{ background: 'var(--color-accent)', color: '#fff' }}
              >
                {savingBlock ? 'Saving...' : editingBlock ? 'Save Changes' : 'Schedule Block'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
