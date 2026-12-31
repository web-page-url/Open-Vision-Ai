import { formatMinHHMM, type Task, type TimeBlock } from '../../../lib/daypilotApi';

interface ClockDialWidgetProps {
  selectedDate: string;
  blocks: TimeBlock[];
  tasks: Task[];
  wakeMin?: number;
  bedMin?: number;
  variant?: 'card' | 'floating';
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayLabelFromIso(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? 'Today' : SHORT_DAYS[d.getDay()];
}

export function ClockDialWidget({
  selectedDate,
  blocks,
  tasks,
  wakeMin = 6 * 60 + 15,
  bedMin = 22 * 60 + 30,
  variant = 'card',
}: ClockDialWidgetProps) {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const span = Math.max(60, bedMin - wakeMin);
  const progress = Math.min(1, Math.max(0, (nowMin - wakeMin) / span));
  const activeTicks = Math.round(progress * 60);

  const sortedBlocks = [...blocks].sort((a, b) => a.start_min - b.start_min);
  const upcomingBlocks = sortedBlocks.filter((b) => b.end_min > nowMin);
  const openTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');

  const nextLabel = upcomingBlocks[0]
    ? `${formatMinHHMM(upcomingBlocks[0].start_min)} ${upcomingBlocks[0].title}`
    : openTasks[0]
      ? openTasks[0].title
      : 'Nothing scheduled';

  const laterLabel = upcomingBlocks[1]
    ? `later ${formatMinHHMM(upcomingBlocks[1].start_min)} ${upcomingBlocks[1].title}`
    : openTasks[1]
      ? `later · ${openTasks[1].title}`
      : null;

  const ticks = Array.from({ length: 60 }, (_, i) => i);
  const radius = 76;
  const circ = 2 * Math.PI * radius;
  const arcLen = Math.max(0.06, progress) * circ;

  const isFloating = variant === 'floating';
  return (
    <div
      className={`relative mx-auto shrink-0 ${isFloating ? 'h-[196px] w-[196px]' : 'h-[184px] w-[184px]'}`}
      aria-label={`Schedule clock dial: next up ${nextLabel}`}
      style={
        isFloating
          ? { filter: 'drop-shadow(0 0 28px color-mix(in srgb, var(--color-accent) 26%, transparent))' }
          : undefined
      }
    >
      <svg viewBox="0 0 210 210" className="h-full w-full">
        <circle
          cx="105"
          cy="105"
          r="98"
          fill={isFloating ? 'color-mix(in srgb, var(--color-accent) 10%, rgba(4, 15, 34, 0.36))' : 'var(--dp-glass-bg)'}
          stroke={isFloating ? 'color-mix(in srgb, var(--color-accent) 32%, transparent)' : 'var(--dp-glass-border)'}
          strokeWidth="1.2"
        />
        {ticks.map((i) => {
          const a = ((i - 15) / 60) * Math.PI * 2;
          const big = i % 5 === 0;
          const r1 = big ? 82 : 88;
          const r2 = 94;
          const lit = i <= activeTicks;
          return (
            <line
              key={i}
              x1={105 + r1 * Math.cos(a)}
              y1={105 + r1 * Math.sin(a)}
              x2={105 + r2 * Math.cos(a)}
              y2={105 + r2 * Math.sin(a)}
              stroke={lit ? 'var(--color-accent)' : 'var(--color-text-tertiary)'}
              strokeWidth={big ? 2.4 : 1.2}
              opacity={lit ? 0.95 : 0.45}
              strokeLinecap="round"
            />
          );
        })}
        <circle
          cx="105"
          cy="105"
          r={radius}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${arcLen} ${circ}`}
          transform="rotate(-90 105 105)"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-7 text-center">
        <div
          className="text-[10px] font-semibold uppercase tracking-[0.2em]"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          {dayLabelFromIso(selectedDate)} • Next
        </div>
        <div
          className="mt-1 text-[13px] font-semibold leading-snug line-clamp-2"
          style={{ color: 'var(--color-text)' }}
        >
          {nextLabel}
        </div>
        {laterLabel && (
          <div
            className="mt-1 text-[11px] leading-tight line-clamp-1"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {laterLabel}
          </div>
        )}
      </div>
    </div>
  );
}
