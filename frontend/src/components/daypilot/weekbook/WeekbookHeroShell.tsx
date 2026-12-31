import { useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  LayoutGrid,
  Leaf,
  Loader2,
  Mic,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
} from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi, type Task, type TimeBlock } from '../../../lib/daypilotApi';
import { ThemeSwitcher } from '../../ThemeSwitcher';
import { ClockDialWidget } from './ClockDialWidget';

export type SanctuaryTabKey =
  | 'today'
  | 'calendar'
  | 'journal'
  | 'vision'
  | 'goals'
  | 'routines'
  | 'insights'
  | 'youtube'
  | 'settings';

const NAV_ITEMS: Array<{ key: SanctuaryTabKey; path: string; label: string }> = [
  { key: 'today', path: '/daypilot', label: 'Overview' },
  { key: 'calendar', path: '/daypilot/calendar', label: 'Week' },
  { key: 'journal', path: '/daypilot/journal', label: 'Journal' },
  { key: 'vision', path: '/daypilot/vision', label: 'Vision' },
  { key: 'goals', path: '/daypilot/goals', label: '2027 Goals' },
  { key: 'routines', path: '/daypilot/routines', label: 'Goals & routines' },
  { key: 'insights', path: '/daypilot/insights', label: 'Insights' },
  { key: 'youtube', path: '/daypilot/youtube', label: 'YouTube' },
  { key: 'settings', path: '/daypilot/settings', label: 'Settings' },
];

interface WeekbookHeroShellProps {
  activeTab: SanctuaryTabKey;
  onNavigate: (path: string) => void;
  selectedDate: string;
  todayIso: string;
  onResetToday: () => void;
  displayName: string;
  isSunrise: boolean;
  onToggleAuroraSunrise: () => void;
  onToggleClassicMode: () => void;
  onOpenVoice: () => void;
  onOpenVoiceSetup: () => void;
  onOpenQuickCapture: () => void;
  onOpenDebrief: () => void;
  onAiSubmitted: () => void;
  showHero: boolean;
  blocks: TimeBlock[];
  tasks: Task[];
  wakeMin?: number;
  bedMin?: number;
}

function greetingForHour(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatEyebrowDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d
    .toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    .toUpperCase();
}

export function WeekbookHeroShell({
  activeTab,
  onNavigate,
  selectedDate,
  todayIso,
  onResetToday,
  displayName,
  isSunrise,
  onToggleAuroraSunrise,
  onToggleClassicMode,
  onOpenVoice,
  onOpenVoiceSetup,
  onOpenQuickCapture,
  onOpenDebrief,
  onAiSubmitted,
  showHero,
  blocks,
  tasks,
  wakeMin,
  bedMin,
}: WeekbookHeroShellProps) {
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);

  const name = displayName.trim() || 'Anubhav';
  const greeting = greetingForHour(new Date().getHours());

  const handleQuickAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    if (!q || sending) return;
    setSending(true);
    try {
      const res = await daypilotApi.runCoach({ prompt: q });
      setPrompt('');
      const msg = res.reply || res.message;
      if (msg) {
        toast.success(msg.slice(0, 140));
      } else {
        toast.success('DayPilot updated');
      }
      onAiSubmitted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not run command');
    } finally {
      setSending(false);
    }
  };

  return (
    <header className="space-y-6">
      {/* Floating Pill Top Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('/daypilot')}
          className="flex items-center gap-2 cursor-pointer"
        >
          <span
            className="flex h-7 w-7 items-center justify-center rounded-full"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Leaf size={14} strokeWidth={2.4} />
          </span>
          <span
            className="font-editorial italic text-xl font-medium tracking-tight"
            style={{ color: 'var(--color-text)' }}
          >
            DayPilot
          </span>
        </button>

        {/* Center Pill Tabs */}
        <nav
          aria-label="DayPilot navigation"
          className="dp-glass flex items-center gap-1 rounded-full p-1 overflow-x-auto max-w-full"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.path)}
                className="rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition cursor-pointer"
                style={{
                  background: active ? 'var(--color-text)' : 'transparent',
                  color: active ? 'var(--color-bg)' : 'var(--color-text-secondary)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Right Utility Cluster */}
        <div className="flex items-center gap-1.5">
          {selectedDate !== todayIso && (
            <button
              type="button"
              onClick={onResetToday}
              className="dp-glass inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-medium cursor-pointer"
              style={{ color: 'var(--color-accent)' }}
            >
              <RotateCcw size={11} /> Today
            </button>
          )}
          <button
            type="button"
            onClick={onOpenDebrief}
            title="Evening Debrief"
            className="dp-glass hidden sm:inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium cursor-pointer"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <Moon size={12} /> Debrief
          </button>
          <button
            type="button"
            onClick={onOpenQuickCapture}
            title="Quick Capture (Ctrl+Shift+K)"
            className="dp-glass flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
            style={{ color: 'var(--color-text)' }}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            onClick={onToggleClassicMode}
            title="Switch to Classic Cockpit layout"
            className="dp-glass flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <LayoutGrid size={13} />
          </button>
          <button
            type="button"
            onClick={onToggleAuroraSunrise}
            title={isSunrise ? 'Switch to Aurora Night' : 'Switch to Alpine Sunrise'}
            aria-label={isSunrise ? 'Switch to Aurora Night' : 'Switch to Alpine Sunrise'}
            className="dp-glass flex h-8 w-8 items-center justify-center rounded-full cursor-pointer"
            style={{ color: 'var(--color-accent)' }}
          >
            {isSunrise ? <Moon size={14} /> : <Sun size={14} />}
          </button>
          <ThemeSwitcher variant="compact" />
        </div>
      </div>

      {/* Open Editorial Aurora Hero */}
      {showHero && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pt-2 pb-1">
          <div className="min-w-0 flex-1 space-y-4">
            <div>
              <div
                className="text-[11px] font-medium uppercase tracking-[0.22em]"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                {formatEyebrowDate(selectedDate)}
              </div>
              <h1
                className="font-editorial mt-1.5 text-4xl sm:text-5xl font-normal tracking-tight leading-[1.08]"
                style={{ color: 'var(--color-text)' }}
              >
                {greeting},{' '}
                <em className="italic" style={{ color: 'var(--color-accent)' }}>
                  {name}.
                </em>
              </h1>
            </div>

            {/* Unified Floating Glass Voice + AI Command Bar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onOpenVoice}
                className="dp-glass inline-flex items-center gap-2.5 rounded-full px-3 py-1.5 pr-4 text-xs font-medium cursor-pointer transition hover:opacity-95"
                style={{ color: 'var(--color-text)' }}
              >
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-full"
                  style={{
                    background: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  <Mic size={13} />
                </span>
                <span>Talk through your week</span>
                <AudioLines size={14} style={{ color: 'var(--color-accent)' }} />
              </button>

              <form
                onSubmit={(e) => void handleQuickAsk(e)}
                className="dp-glass flex flex-1 min-w-[220px] max-w-[340px] items-center gap-1.5 rounded-full pl-4 pr-1.5 py-1"
              >
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask AI or add a task…"
                  aria-label="Ask DayPilot AI or add a task"
                  className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:opacity-65"
                  style={{ color: 'var(--color-text)' }}
                />
                <button
                  type="submit"
                  disabled={sending || !prompt.trim()}
                  aria-label="Submit DayPilot prompt"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full cursor-pointer transition disabled:opacity-45"
                  style={{
                    background: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  {sending ? <Loader2 size={13} className="animate-spin" /> : <ArrowUp size={14} />}
                </button>
              </form>

              <button
                type="button"
                onClick={onOpenVoiceSetup}
                className="dp-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer transition hover:opacity-95"
                style={{ color: 'var(--color-text)' }}
              >
                <Sparkles size={13} style={{ color: 'var(--color-accent)' }} />
                <span>Set up by voice</span>
              </button>
            </div>
          </div>

          <div className="shrink-0">
            <ClockDialWidget
              selectedDate={selectedDate}
              blocks={blocks}
              tasks={tasks}
              wakeMin={wakeMin}
              bedMin={bedMin}
              variant="floating"
            />
          </div>
        </div>
      )}
    </header>
  );
}
