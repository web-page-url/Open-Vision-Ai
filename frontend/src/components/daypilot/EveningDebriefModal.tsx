import { useEffect, useState } from 'react';
import { Check, Loader2, Moon, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type DebriefSnapshot } from '../../lib/daypilotApi';

export interface EveningDebriefModalProps {
  open: boolean;
  localDate?: string;
  onClose: () => void;
  onCompleted?: () => void;
  /** Optional snapshot override for deterministic SSR render tests. */
  initialSnapshot?: DebriefSnapshot | null;
}

export function EveningDebriefModal({
  open,
  localDate,
  onClose,
  onCompleted,
  initialSnapshot,
}: EveningDebriefModalProps) {
  const [snapshot, setSnapshot] = useState<DebriefSnapshot | null>(initialSnapshot ?? null);
  const [loading, setLoading] = useState(!initialSnapshot);
  const [submitting, setSubmitting] = useState(false);
  const [markDoneIds, setMarkDoneIds] = useState<string[]>([]);
  const [rolloverAll, setRolloverAll] = useState(true);
  const [draftTomorrow, setDraftTomorrow] = useState(true);
  const [wins, setWins] = useState(initialSnapshot?.checkin.evening_wins ?? '');
  const [carryNote, setCarryNote] = useState(initialSnapshot?.checkin.evening_carry_note ?? '');

  useEffect(() => {
    if (!open || initialSnapshot) return;
    let alive = true;
    setLoading(true);
    daypilotApi
      .getDebriefSnapshot(localDate)
      .then((snap) => {
        if (!alive) return;
        setSnapshot(snap);
        setWins(snap.checkin.evening_wins || '');
        setCarryNote(snap.checkin.evening_carry_note || '');
      })
      .catch((err) => {
        if (alive) toast.error(err instanceof Error ? err.message : 'Failed to load debrief');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, localDate, initialSnapshot]);

  if (!open) return null;

  const toggleDone = (id: string) => {
    setMarkDoneIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const res = await daypilotApi.completeDebrief({
        local_date: snapshot?.local_date ?? localDate,
        completed_task_ids: markDoneIds,
        rollover_all_unfinished: rolloverAll,
        evening_wins: wins,
        evening_carry_note: carryNote,
        draft_tomorrow_plan: draftTomorrow,
      });
      toast.success(res.summary || 'Evening review saved!');
      window.dispatchEvent(new Event('daypilot:refresh'));
      onCompleted?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save evening debrief');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="60-Second Evening Debrief"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
    >
      <div
        className="w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        style={{
          background: 'var(--color-bg-secondary)',
          border: '1px solid var(--color-border)',
          color: 'var(--color-text)',
        }}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center"
              style={{
                background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)',
                color: 'var(--color-accent)',
              }}
            >
              <Moon size={16} />
            </span>
            <div>
              <h2 className="text-sm font-semibold">60-Second Evening Debrief</h2>
              <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                {snapshot ? `${snapshot.local_date} → prep ${snapshot.tomorrow_date}` : 'Loading today…'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Evening Debrief"
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading || !snapshot ? (
            <div className="flex items-center justify-center py-8 gap-2" style={{ color: 'var(--color-text-secondary)' }}>
              <Loader2 size={16} className="animate-spin" />
              Loading today&apos;s snapshot…
            </div>
          ) : (
            <>
              {/* Step 1: Summary strip */}
              <div
                className="grid grid-cols-3 gap-2 rounded-xl p-3 text-center"
                style={{
                  background: 'var(--color-bg-tertiary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div>
                  <div className="text-base font-bold" style={{ color: 'var(--color-accent)' }}>
                    {snapshot.completed_count + markDoneIds.length}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                    Done Today
                  </div>
                </div>
                <div>
                  <div className="text-base font-bold">
                    {Math.max(0, snapshot.unfinished_count - markDoneIds.length)}
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                    Open to Roll
                  </div>
                </div>
                <div>
                  <div className="text-base font-bold">{(snapshot.planned_min / 60).toFixed(1)}h</div>
                  <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                    Scheduled
                  </div>
                </div>
              </div>

              {/* Step 2: Quick check off unfinished tasks */}
              {snapshot.unfinished_tasks.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold">1. Did you finish any of these?</div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {snapshot.unfinished_tasks.map((t) => {
                      const checked = markDoneIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleDone(t.id)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left cursor-pointer"
                          style={{
                            background: checked
                              ? 'color-mix(in srgb, var(--color-accent) 14%, var(--color-bg-tertiary))'
                              : 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                          }}
                        >
                          <span className={checked ? 'line-through opacity-75' : ''}>{t.title}</span>
                          {checked && <Check size={13} style={{ color: 'var(--color-accent)' }} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 3: Wins & Carry note */}
              <div className="space-y-2">
                <label className="block font-semibold">2. Top win today</label>
                <input
                  type="text"
                  value={wins}
                  onChange={(e) => setWins(e.target.value)}
                  placeholder="e.g. Shipped AI copilot drawer & completed deep work sprint"
                  className="w-full rounded-lg px-3 py-2 text-xs outline-none"
                  style={{
                    background: 'var(--color-bg-tertiary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div className="space-y-2">
                <label className="block font-semibold">3. Carry note for tomorrow</label>
                <input
                  type="text"
                  value={carryNote}
                  onChange={(e) => setCarryNote(e.target.value)}
                  placeholder="e.g. Start with Frog deliverable at 09:00"
                  className="w-full rounded-lg px-3 py-2 text-xs outline-none"
                  style={{
                    background: 'var(--color-bg-tertiary)',
                    border: '1px solid var(--color-border)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              {/* Toggles */}
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rolloverAll}
                    onChange={(e) => setRolloverAll(e.target.checked)}
                  />
                  <span>Roll remaining unfinished tasks to {snapshot.tomorrow_date}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftTomorrow}
                    onChange={(e) => setDraftTomorrow(e.target.checked)}
                  />
                  <span>Auto-draft tomorrow&apos;s best day plan (approval-gated)</span>
                </label>
              </div>
            </>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 px-5 py-3"
          style={{ borderTop: '1px solid var(--color-border)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs cursor-pointer"
            style={{
              background: 'var(--color-bg-tertiary)',
              color: 'var(--color-text-secondary)',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading || submitting}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            {submitting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            Complete Shutdown
          </button>
        </div>
      </div>
    </div>
  );
}
