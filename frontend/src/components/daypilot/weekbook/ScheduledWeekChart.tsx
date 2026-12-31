import { useCallback, useEffect, useState } from 'react';
import { daypilotApi, type BlockCategory, type CalendarDayPayload } from '../../../lib/daypilotApi';

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const AREA_META: Array<{ key: BlockCategory | 'other'; label: string; color: string }> = [
  { key: 'office', label: 'Office & Work', color: '#a78bfa' },
  { key: 'youtube', label: 'YouTube & Creative', color: '#22d3ee' },
  { key: 'life', label: 'Life & Health', color: '#34d399' },
  { key: 'commitment', label: 'Commitments & Anchors', color: '#fbbf24' },
];

export function formatMinutesCompact(mins: number): string {
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  if (h <= 0) return `${r}m`;
  return r > 0 ? `${h}h ${r}m` : `${h}h`;
}

function currentWeekBounds(): { start: string; end: string } {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: fmt(mon), end: fmt(sun) };
}

export function ScheduledWeekChartView({ days }: { days: CalendarDayPayload[] }) {
  const dayMins = Array.from({ length: 7 }, (_, i) => {
    const d = days[i];
    if (!d) return 0;
    return d.blocks.reduce((sum, b) => sum + Math.max(0, b.end_min - b.start_min), 0);
  });
  const totalMins = dayMins.reduce((a, b) => a + b, 0);

  const areaTotals: Record<string, number> = {
    office: 0,
    youtube: 0,
    life: 0,
    commitment: 0,
  };
  for (const d of days) {
    for (const b of d.blocks) {
      const dur = Math.max(0, b.end_min - b.start_min);
      if (b.category === 'office') areaTotals.office += dur;
      else if (b.category === 'youtube') areaTotals.youtube += dur;
      else if (b.category === 'life') areaTotals.life += dur;
      else areaTotals.commitment += dur;
    }
  }

  const maxVal = Math.max(...dayMins, 60);
  const w = 340;
  const h = 130;
  const pad = 10;
  const pts = dayMins.map(
    (v, i) => [pad + (i * (w - pad * 2)) / 6, h - 14 - (v / maxVal) * (h - 32)] as const,
  );
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  const topArea = AREA_META.slice().sort(
    (a, b) => (areaTotals[b.key] ?? 0) - (areaTotals[a.key] ?? 0),
  )[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section className="dp-glass rounded-[20px] p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h3
            className="text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Scheduled this week
          </h3>
          <span
            className="font-editorial text-2xl italic"
            style={{ color: 'var(--color-text)' }}
          >
            {formatMinutesCompact(totalMins)}
          </span>
        </div>

        <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 w-full h-[130px]" aria-label="Scheduled time by day">
          <defs>
            <linearGradient id="wb-area-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.42" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path
            d={`${line} L${pts[pts.length - 1][0]},${h - 8} L${pts[0][0]},${h - 8} Z`}
            fill="url(#wb-area-grad)"
          />
          <path
            d={line}
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {pts.map((p, i) => (
            <circle
              key={i}
              cx={p[0]}
              cy={p[1]}
              r="3.5"
              fill="var(--color-bg)"
              stroke="var(--color-accent)"
              strokeWidth="2"
            />
          ))}
        </svg>

        <div className="mt-1 flex justify-between text-[11px]">
          {DAY_LABELS.map((lbl, i) => (
            <span key={lbl} className="flex-1 text-center">
              <span style={{ color: 'var(--color-text-tertiary)' }}>{lbl}</span>
              <br />
              <span style={{ color: 'var(--color-text-secondary)' }}>
                {formatMinutesCompact(dayMins[i])}
              </span>
            </span>
          ))}
        </div>
      </section>

      <section className="dp-glass rounded-[20px] p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <h3
              className="text-[10px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              Time by area
            </h3>
            <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              {formatMinutesCompact(totalMins)} scheduled
            </span>
          </div>

          <div className="mt-4 space-y-3.5">
            {AREA_META.map((area) => {
              const mins = areaTotals[area.key] ?? 0;
              const pct = totalMins > 0 ? Math.round((mins / totalMins) * 100) : 0;
              return (
                <div key={area.key}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                      {area.label}
                    </span>
                    <span style={{ color: 'var(--color-text-secondary)' }}>
                      {formatMinutesCompact(mins)} ({pct}%)
                    </span>
                  </div>
                  <div
                    className="mt-1.5 h-2 overflow-hidden rounded-full"
                    style={{ background: 'var(--color-border)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${pct}%`,
                        background: area.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="mt-4 text-xs leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
          {totalMins > 0
            ? `${topArea.label} holds the largest share of your scheduled blocks this week.`
            : 'No blocks scheduled for this week yet — apply a Weekday Blueprint or plan from Today Cockpit.'}
        </p>
      </section>
    </div>
  );
}

export function ScheduledWeekChart() {
  const [days, setDays] = useState<CalendarDayPayload[] | null>(null);

  const load = useCallback(async () => {
    try {
      const { start, end } = currentWeekBounds();
      const res = await daypilotApi.getCalendar(start, end);
      setDays(res.days);
    } catch {
      // stay quiet if unavailable
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!days) return null;
  return <ScheduledWeekChartView days={days} />;
}
