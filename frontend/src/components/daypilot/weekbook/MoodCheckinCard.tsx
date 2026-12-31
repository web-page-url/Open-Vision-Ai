import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { daypilotApi, type MoodLevel } from '../../../lib/daypilotApi';

interface MoodCheckinCardProps {
  localDate: string;
  initialMood: MoodLevel | null;
  onUpdated?: (mood: MoodLevel | null) => void;
}

const MOODS: Array<{ id: MoodLevel; label: string }> = [
  { id: 'rough', label: 'Rough' },
  { id: 'low', label: 'Low' },
  { id: 'okay', label: 'Okay' },
  { id: 'good', label: 'Good' },
  { id: 'great', label: 'Great' },
];

function MoodFace({ mood, active }: { mood: MoodLevel; active: boolean }) {
  const mouth =
    mood === 'rough'
      ? 'M14 27 Q20 22 26 27'
      : mood === 'low'
        ? 'M14 26 Q20 24 26 26'
        : mood === 'okay'
          ? 'M14 25 L26 25'
          : mood === 'good'
            ? 'M14 23 Q20 28 26 23'
            : 'M13 22 Q20 30 27 22';
  const stroke = active ? 'var(--color-on-accent)' : 'var(--color-text-secondary)';
  return (
    <svg viewBox="0 0 40 40" className="h-8 w-8">
      <circle
        cx="20"
        cy="20"
        r="16"
        fill={active ? 'var(--color-accent)' : 'transparent'}
        stroke={active ? 'var(--color-accent)' : 'var(--color-border)'}
        strokeWidth="1.6"
      />
      <circle cx="14.5" cy="16.5" r="1.7" fill={stroke} />
      <circle cx="25.5" cy="16.5" r="1.7" fill={stroke} />
      <path d={mouth} stroke={stroke} strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function MoodCheckinCard({ localDate, initialMood, onUpdated }: MoodCheckinCardProps) {
  const [mood, setMood] = useState<MoodLevel | null>(initialMood);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMood(initialMood);
  }, [initialMood, localDate]);

  const selectMood = async (next: MoodLevel) => {
    const clearing = mood === next;
    const prev = mood;
    setMood(clearing ? null : next);
    setSaving(true);
    try {
      const res = await daypilotApi.updateWellness(
        clearing
          ? { local_date: localDate, clear_mood: true }
          : { local_date: localDate, mood: next },
      );
      const persisted = res.checkin.mood ?? null;
      setMood(persisted);
      onUpdated?.(persisted);
    } catch (err) {
      setMood(prev);
      toast.error(err instanceof Error ? err.message : 'Could not save mood check-in');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="dp-glass rounded-[20px] p-4 flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <h3
          className="text-[10px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          Daily check-in
        </h3>
        {mood && (
          <span
            className="text-[11px] font-medium capitalize"
            style={{ color: 'var(--color-accent)' }}
          >
            Feeling {mood}
          </span>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-1">
        {MOODS.map((m) => {
          const active = mood === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={saving}
              aria-pressed={active}
              aria-label={`Check in as ${m.label}`}
              onClick={() => void selectMood(m.id)}
              className="flex flex-col items-center gap-1 rounded-xl px-1.5 py-1 transition cursor-pointer"
              style={{
                background: active ? 'var(--color-accent-subtle)' : 'transparent',
              }}
            >
              <MoodFace mood={m.id} active={active} />
              <span
                className="text-[10px]"
                style={{
                  color: active ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {m.label}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
