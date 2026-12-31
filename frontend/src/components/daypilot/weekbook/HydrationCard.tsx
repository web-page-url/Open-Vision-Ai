import { useEffect, useState } from 'react';
import { GlassWater, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi } from '../../../lib/daypilotApi';

interface HydrationCardProps {
  localDate: string;
  initialGlasses: number;
  target?: number;
  onUpdated?: (glasses: number) => void;
}

export function HydrationCard({
  localDate,
  initialGlasses,
  target = 8,
  onUpdated,
}: HydrationCardProps) {
  const [glasses, setGlasses] = useState(initialGlasses);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setGlasses(initialGlasses);
  }, [initialGlasses, localDate]);

  const adjust = async (delta: number) => {
    const next = Math.max(0, Math.min(16, glasses + delta));
    if (next === glasses) return;
    const prev = glasses;
    setGlasses(next);
    setSaving(true);
    try {
      const res = await daypilotApi.updateWellness({
        local_date: localDate,
        hydration_delta: delta,
      });
      const persisted = res.checkin.hydration_glasses ?? next;
      setGlasses(persisted);
      onUpdated?.(persisted);
    } catch (err) {
      setGlasses(prev);
      toast.error(err instanceof Error ? err.message : 'Could not save hydration');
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
          Hydration
        </h3>
        <GlassWater size={16} style={{ color: 'var(--color-accent)' }} />
      </div>

      <div className="mt-2.5 flex items-end gap-2">
        <span
          className="font-editorial text-3xl italic leading-none"
          style={{ color: 'var(--color-text)' }}
        >
          {glasses}
          <span
            className="text-lg not-italic font-normal"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            /{target}
          </span>
        </span>
        <span className="pb-0.5 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          glasses
        </span>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden>
          {Array.from({ length: target }, (_, i) => (
            <span
              key={i}
              className="h-4 flex-1 rounded-[5px] transition-all"
              style={{
                background: i < glasses ? 'var(--color-accent)' : 'var(--color-border)',
                opacity: i < glasses ? 0.92 : 0.55,
              }}
            />
          ))}
        </div>
        <button
          type="button"
          aria-label="Remove a glass of water"
          disabled={saving || glasses <= 0}
          onClick={() => void adjust(-1)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-35"
          style={{
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          aria-label="Add a glass of water"
          disabled={saving || glasses >= 16}
          onClick={() => void adjust(1)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-35"
          style={{
            background: 'var(--color-accent)',
            color: 'var(--color-on-accent)',
          }}
        >
          <Plus size={13} />
        </button>
      </div>
    </section>
  );
}
