import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  CalendarCheck2,
  CalendarDays,
  Clapperboard,
  Target,
  Activity,
  Settings2,
  Sparkles,
  Loader2,
  AudioLines,
  AlertTriangle,
  RefreshCw,
  Play,
  RotateCcw,
  Clock,
  Flame,
  Moon,
  BookOpen,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  formatMinHHMM,
  type TodayPayload,
} from '../lib/daypilotApi';
import { TodayCockpit } from '../components/daypilot/TodayCockpit';
import { AiOmnibar } from '../components/daypilot/AiOmnibar';
import { CoachDock } from '../components/daypilot/CoachDock';
import { QuickCaptureModal } from '../components/daypilot/QuickCaptureModal';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import { useScreenContextStore } from '../lib/screenContextStore';
import { useAppStore } from '../lib/store';
import {
  applyThemeToDocument,
  isWeekbookTheme,
  syncPresetSelection,
} from '../lib/themes';
import { ClockDialWidget } from '../components/daypilot/weekbook/ClockDialWidget';
import { MorningBriefCard } from '../components/daypilot/weekbook/MorningBriefCard';
import { GentleNudgeBanner } from '../components/daypilot/weekbook/GentleNudgeBanner';
import { WeekbookHeroShell } from '../components/daypilot/weekbook/WeekbookHeroShell';
import { WeekbookKpiStrip } from '../components/daypilot/weekbook/WeekbookKpiStrip';
import { WeekbookOverviewBento } from '../components/daypilot/weekbook/WeekbookOverviewBento';
import { SanctuaryVoiceDrawer } from '../components/daypilot/weekbook/SanctuaryVoiceDrawer';

const CalendarView = lazy(() =>
  import('../components/daypilot/CalendarView').then((m) => ({ default: m.CalendarView })),
);
const YouTubeStudio = lazy(() =>
  import('../components/daypilot/YouTubeStudio').then((m) => ({ default: m.YouTubeStudio })),
);
const GoalsCommitments = lazy(() =>
  import('../components/daypilot/GoalsCommitments').then((m) => ({ default: m.GoalsCommitments })),
);
const InsightsPanel = lazy(() =>
  import('../components/daypilot/InsightsPanel').then((m) => ({ default: m.InsightsPanel })),
);
const DayPilotSettings = lazy(() =>
  import('../components/daypilot/DayPilotSettings').then((m) => ({ default: m.DayPilotSettings })),
);
const EveningDebriefModal = lazy(() =>
  import('../components/daypilot/EveningDebriefModal').then((m) => ({
    default: m.EveningDebriefModal,
  })),
);
const VoiceSetupWizard = lazy(() =>
  import('../components/daypilot/weekbook/VoiceSetupWizard').then((m) => ({
    default: m.VoiceSetupWizard,
  })),
);
const SanctuaryVisionPage = lazy(() =>
  import('../components/daypilot/weekbook/SanctuaryVisionPage').then((m) => ({
    default: m.SanctuaryVisionPage,
  })),
);
const Sanctuary2027GoalsPage = lazy(() =>
  import('../components/daypilot/weekbook/Sanctuary2027GoalsPage').then((m) => ({
    default: m.Sanctuary2027GoalsPage,
  })),
);
const SanctuaryGoalsRoutinesPage = lazy(() =>
  import('../components/daypilot/weekbook/SanctuaryGoalsRoutinesPage').then((m) => ({
    default: m.SanctuaryGoalsRoutinesPage,
  })),
);
const SanctuaryWeeklyInsightsPage = lazy(() =>
  import('../components/daypilot/weekbook/SanctuaryWeeklyInsightsPage').then((m) => ({
    default: m.SanctuaryWeeklyInsightsPage,
  })),
);
const SanctuaryJournalPage = lazy(() =>
  import('../components/daypilot/weekbook/SanctuaryJournalPage').then((m) => ({
    default: m.SanctuaryJournalPage,
  })),
);

type TabKey =
  | 'today'
  | 'calendar'
  | 'journal'
  | 'vision'
  | 'goals'
  | 'routines'
  | 'youtube'
  | 'insights'
  | 'settings';

const TABS: Array<{ key: TabKey; path: string; label: string; icon: typeof CalendarCheck2 }> = [
  { key: 'today', path: '/daypilot', label: 'Today Cockpit', icon: CalendarCheck2 },
  { key: 'calendar', path: '/daypilot/calendar', label: 'Calendar', icon: CalendarDays },
  { key: 'journal', path: '/daypilot/journal', label: 'Daily Journal', icon: BookOpen },
  { key: 'youtube', path: '/daypilot/youtube', label: 'YouTube Studio', icon: Clapperboard },
  { key: 'goals', path: '/daypilot/goals', label: 'Goals & Commitments', icon: Target },
  { key: 'insights', path: '/daypilot/insights', label: 'Insights', icon: Activity },
  { key: 'settings', path: '/daypilot/settings', label: 'Settings', icon: Settings2 },
];

function tabFromPath(pathname: string): TabKey {
  if (pathname.startsWith('/daypilot/calendar')) return 'calendar';
  if (pathname.startsWith('/daypilot/journal')) return 'journal';
  if (pathname.startsWith('/daypilot/vision')) return 'vision';
  if (pathname.startsWith('/daypilot/routines')) return 'routines';
  if (pathname.startsWith('/daypilot/youtube')) return 'youtube';
  if (pathname.startsWith('/daypilot/goals')) return 'goals';
  if (pathname.startsWith('/daypilot/insights')) return 'insights';
  if (pathname.startsWith('/daypilot/settings')) return 'settings';
  return 'today';
}

function localIsoToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfWeekMon(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function DayPilotPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = tabFromPath(location.pathname);

  const todayIso = useMemo(() => localIsoToday(), []);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [todayData, setTodayData] = useState<TodayPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [debriefOpen, setDebriefOpen] = useState(false);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const [voiceDrawerOpen, setVoiceDrawerOpen] = useState(false);
  const [aiExternalPrompt, setAiExternalPrompt] = useState<string | null>(null);
  const [startingFocus, setStartingFocus] = useState(false);
  const [classicMode, setClassicMode] = useState(false);
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [showClassicGoals, setShowClassicGoals] = useState(false);
  const [showDetailedInsights, setShowDetailedInsights] = useState(false);
  const themePreset = useAppStore((s) => s.settings.themePreset);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const weekbookActive = isWeekbookTheme(themePreset);
  const sanctuaryActive = !classicMode;
  const showScenicBackdrop =
    (sanctuaryActive || weekbookActive) && (todayData?.settings.show_scenic_backdrop ?? true);
  const isSunrise = themePreset === 'weekbook-sunrise';
  const handleToggleAuroraSunrise = useCallback(() => {
    const target = isSunrise ? 'weekbook-aurora' : 'weekbook-sunrise';
    const next = syncPresetSelection(target);
    updateSettings(next);
    applyThemeToDocument(next.theme, next.themePreset);
  }, [isSunrise, updateSettings]);
  const parseHHMM = (val?: string, fallback = 0): number => {
    if (!val || !val.includes(':')) return fallback;
    const [h, m] = val.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : fallback;
  };
  const greetingTime = (() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  })();
  const greetingDateLabel = useMemo(() => {
    const d = new Date(`${selectedDate}T12:00:00`);
    return Number.isNaN(d.getTime())
      ? selectedDate
      : d.toLocaleDateString('en-US', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        });
  }, [selectedDate]);
  const displayName = (todayData?.settings.display_name || '').trim() || 'there';

  const loadToday = useCallback(async (targetDate?: string) => {
    const dt = targetDate ?? selectedDate;
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await daypilotApi.getToday(dt === todayIso ? undefined : dt);
      setTodayData(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load DayPilot';
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, todayIso]);

  useEffect(() => {
    void loadToday(selectedDate);
  }, [loadToday, selectedDate]);

  // Publish live DayPilot screen context for the global AI Copilot (Plan 18 #4)
  useEffect(() => {
    const frog = todayData?.tasks.find((t) => t.is_frog && t.status !== 'done')
      ?? todayData?.tasks.find((t) => t.status === 'in_progress')
      ?? null;
    useScreenContextStore.getState().setDayPilotContext({
      selectedDate,
      activeTab,
      focusedTask: frog
        ? {
            id: frog.id,
            title: frog.title,
            pillar: frog.pillar,
            career_restricted: frog.career_restricted,
          }
        : null,
    });
  }, [selectedDate, activeTab, todayData]);

  // Live refresh when Copilot or Floating Pill applies a DayPilot action
  useEffect(() => {
    const onRefresh = () => void loadToday(selectedDate);
    window.addEventListener('daypilot:refresh', onRefresh);
    return () => window.removeEventListener('daypilot:refresh', onRefresh);
  }, [loadToday, selectedDate]);

  // Global Quick Capture shortcut inside DayPilot: Ctrl+Shift+K or Alt+Q
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') ||
        (e.altKey && e.key.toLowerCase() === 'q')
      ) {
        e.preventDefault();
        setCaptureOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleLoadDemo = async () => {
    try {
      await daypilotApi.toggleDemo(true);
      toast.success('Demo routine loaded (removable anytime in Settings).');
      await loadToday();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Demo seed failed');
    }
  };

  // Momentum Hero calculations
  const heroStats = useMemo(() => {
    if (!todayData) {
      return {
        pct: 0,
        doneCount: 0,
        totalCount: 0,
        scheduledHrs: '0.0',
        spotlightLabel: 'Ready to plan your day',
        spotlightSub: 'Use the AI Omnibar below or press Ctrl+Shift+K',
        spotlightTaskId: null as string | null,
        spotlightDur: 25,
      };
    }
    const totalCount = todayData.tasks.length;
    const doneCount = todayData.tasks.filter((t) => t.status === 'done').length;
    const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
    const totalBlockMin = todayData.blocks.reduce(
      (acc, b) => acc + Math.max(0, b.end_min - b.start_min),
      0,
    );
    const scheduledHrs = (totalBlockMin / 60).toFixed(1);

    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const sortedBlocks = [...todayData.blocks].sort((a, b) => a.start_min - b.start_min);
    const currentBlock = sortedBlocks.find((b) => nowMin >= b.start_min && nowMin < b.end_min);
    const nextBlock = sortedBlocks.find((b) => b.start_min > nowMin);
    const nextTask = todayData.tasks.find((t) => t.status !== 'done' && t.status !== 'archived');

    let spotlightLabel = 'All clear — enjoy your recovery!';
    let spotlightSub = 'Add a task or ask AI to plan tomorrow';
    let spotlightTaskId: string | null = null;
    let spotlightDur = 25;

    if (todayData.focus) {
      spotlightLabel = `In Focus: ${todayData.focus.label}`;
      spotlightSub = `Target ${Math.round(todayData.focus.target_sec / 60)}m · Keep momentum`;
    } else if (currentBlock && selectedDate === todayIso) {
      spotlightLabel = `NOW · ${currentBlock.title}`;
      spotlightSub = `${formatMinHHMM(currentBlock.start_min)} – ${formatMinHHMM(currentBlock.end_min)} (${currentBlock.category})`;
      spotlightTaskId = currentBlock.task_id ?? null;
      spotlightDur = Math.min(50, Math.max(15, currentBlock.end_min - nowMin));
    } else if (nextBlock) {
      spotlightLabel = `NEXT · ${nextBlock.title}`;
      spotlightSub = `Starts ${formatMinHHMM(nextBlock.start_min)} – ${formatMinHHMM(nextBlock.end_min)}`;
      spotlightTaskId = nextBlock.task_id ?? null;
      spotlightDur = Math.min(50, Math.max(15, nextBlock.end_min - nextBlock.start_min));
    } else if (nextTask) {
      spotlightLabel = `TOP TASK · ${nextTask.title}`;
      spotlightSub = `${nextTask.pillar.toUpperCase()} · ${nextTask.estimated_min}m`;
      spotlightTaskId = nextTask.id;
      spotlightDur = Math.min(50, Math.max(15, nextTask.estimated_min));
    }

    return {
      pct,
      doneCount,
      totalCount,
      scheduledHrs,
      spotlightLabel,
      spotlightSub,
      spotlightTaskId,
      spotlightDur,
    };
  }, [todayData, selectedDate, todayIso]);

  const weekStrip = useMemo(() => {
    const mon = startOfWeekMon(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const dateStr = addDays(mon, i);
      return {
        dateStr,
        dayLabel: SHORT_DAYS[i],
        dayNum: Number(dateStr.slice(8, 10)),
        isToday: dateStr === todayIso,
        isSelected: dateStr === selectedDate,
      };
    });
  }, [selectedDate, todayIso]);

  const handleHeroStartFocus = async () => {
    setStartingFocus(true);
    try {
      await daypilotApi.startFocus({
        task_id: heroStats.spotlightTaskId ?? undefined,
        label: heroStats.spotlightLabel.replace(/^(NOW|NEXT|TOP TASK)\s*·\s*/, ''),
        target_min: heroStats.spotlightDur,
      });
      toast.success('Focus sprint started!');
      await loadToday();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not start focus');
    } finally {
      setStartingFocus(false);
    }
  };

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - heroStats.pct / 100);
  const showHeroAndAi = (activeTab === 'today' || activeTab === 'calendar') && Boolean(todayData);

  return (
    <div className="h-full overflow-y-auto relative">
      {showScenicBackdrop && (
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 overflow-hidden select-none ${
            sanctuaryActive ? 'h-[540px]' : 'h-[440px]'
          }`}
          aria-hidden="true"
        >
          <img
            src={isSunrise ? '/weekbook/hero-alpine-sunrise.webp' : '/weekbook/hero-aurora-night.webp'}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover object-top"
          />
          <div
            className="absolute inset-0"
            style={{
              background: isSunrise
                ? 'linear-gradient(to bottom, rgba(232,243,251,0.42) 0%, rgba(232,243,251,0.14) 40%, var(--color-bg) 96%)'
                : 'linear-gradient(to bottom, rgba(2,11,28,0.34) 0%, rgba(2,11,28,0.14) 42%, var(--color-bg) 96%)',
            }}
          />
        </div>
      )}

      <div className={`relative z-10 px-4 sm:px-6 pt-5 pb-36 space-y-5 ${sanctuaryActive ? 'max-w-[1380px] mx-auto' : ''}`}>
      <style>{`
        .dp-hero-card {
          background: linear-gradient(135deg, color-mix(in srgb, var(--color-accent) 12%, var(--color-bg-secondary)), var(--color-bg-secondary));
          border: 1px solid color-mix(in srgb, var(--color-accent) 28%, var(--color-border));
          box-shadow: 0 8px 30px -12px rgba(0, 0, 0, 0.25);
        }
        .dp-ring-progress {
          transition: stroke-dashoffset 0.6s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .dp-cta-glow {
          box-shadow: 0 0 18px -4px color-mix(in srgb, var(--color-accent) 65%, transparent);
          transition: transform 0.15s ease, box-shadow 0.2s ease;
        }
        .dp-cta-glow:hover {
          transform: translateY(-1px);
        }
        @media (prefers-reduced-motion: reduce) {
          .dp-ring-progress, .dp-cta-glow {
            transition: none !important;
          }
          .dp-cta-glow:hover {
            transform: none !important;
          }
        }
      `}</style>

      {sanctuaryActive ? (
        <WeekbookHeroShell
          activeTab={activeTab}
          onNavigate={(path) => navigate(path)}
          selectedDate={selectedDate}
          todayIso={todayIso}
          onResetToday={() => setSelectedDate(todayIso)}
          displayName={todayData?.settings.display_name || 'Anubhav'}
          isSunrise={isSunrise}
          onToggleAuroraSunrise={handleToggleAuroraSunrise}
          onToggleClassicMode={() => setClassicMode(true)}
          onOpenVoice={() => setVoiceDrawerOpen((v) => !v)}
          onOpenVoiceSetup={() => setVoiceSetupOpen(true)}
          onOpenQuickCapture={() => setCaptureOpen(true)}
          onOpenDebrief={() => setDebriefOpen(true)}
          onAiSubmitted={() => void loadToday()}
          showHero={activeTab === 'today' && Boolean(todayData)}
          blocks={todayData?.blocks ?? []}
          tasks={todayData?.tasks ?? []}
          wakeMin={parseHHMM(todayData?.settings.wake_hhmm, 6 * 60 + 15)}
          bedMin={parseHHMM(todayData?.settings.bedtime_hhmm, 22 * 60 + 30)}
        />
      ) : (
      <>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--color-text)' }}>
              DayPilot
            </h1>
            <span
              className="text-[11px] px-2 py-0.5 rounded-full font-medium"
              style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981' }}
            >
              AI-First · {todayData?.settings.ai_mode ?? 'offline'}
            </span>
            {selectedDate !== todayIso && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayIso)}
                className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full font-medium cursor-pointer"
                style={{
                  background: 'rgba(245,158,11,0.16)',
                  color: '#f59e0b',
                  border: '1px solid rgba(245,158,11,0.35)',
                }}
              >
                <RotateCcw size={11} />
                Viewing {selectedDate} · Back to Today
              </button>
            )}
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
            Executive Productivity OS · Innodata Remote + Dual YouTube + Protected Recovery
          </p>
        </div>

        <div className="flex items-center gap-2">
          {classicMode && (
            <button
              type="button"
              onClick={() => setClassicMode(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{
                background: 'var(--color-accent-subtle)',
                border: '1px solid var(--color-accent)',
                color: 'var(--color-accent)',
              }}
            >
              <Sparkles size={13} />
              <span>Sanctuary View</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDebriefOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{
              background: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
            title="Run 60-second evening shutdown & tomorrow auto-prep"
          >
            <Moon size={13} style={{ color: 'var(--color-accent)' }} />
            <span>Evening Debrief</span>
          </button>
          <ThemeSwitcher variant="compact" />
          <button
            onClick={() => navigate('/ultron')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{
              background: 'var(--color-bg-secondary)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          >
            <AudioLines size={14} style={{ color: 'var(--color-accent)' }} />
            Voice HUD
          </button>
        </div>
      </div>

      {/* 6-Screen Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b pb-3" style={{ borderColor: 'var(--color-border)' }}>
        {TABS.map(({ key, path, label, icon: Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              onClick={() => navigate(path)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors"
              style={{
                background: active ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                color: active ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              <Icon size={14} />
              {label}
            </button>
          );
        })}
      </div>

      {/* Live Momentum Hero Banner + 7-Day Mini-Calendar Strip + AI Omnibar */}
      {showHeroAndAi && todayData && (
        <div className="space-y-3">
          {weekbookActive && (
            <div className="flex flex-wrap items-center justify-between gap-4 pt-1 pb-1">
              <div className="min-w-0 flex-1">
                <p
                  className="text-[10px] font-semibold uppercase tracking-[0.22em]"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {greetingDateLabel}
                </p>
                <h2
                  className="mt-1 font-editorial text-[clamp(1.75rem,3.6vw,2.75rem)] font-medium leading-[1.08]"
                  style={{ color: 'var(--color-text)' }}
                >
                  {greetingTime},{' '}
                  <em className="italic" style={{ color: 'var(--color-accent)' }}>
                    {displayName}.
                  </em>
                </h2>
              </div>
              <div className="hidden md:block">
                <ClockDialWidget
                  selectedDate={selectedDate}
                  blocks={todayData.blocks}
                  tasks={todayData.tasks}
                />
              </div>
            </div>
          )}
          <div className="dp-hero-card rounded-2xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            {/* Progress Ring + Metric */}
            <div className="lg:col-span-3 flex items-center gap-3.5">
              <div className="relative w-16 h-16 shrink-0">
                <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
                  <circle
                    cx="32"
                    cy="32"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--color-border)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    className="dp-ring-progress"
                  />
                </svg>
                <div
                  className="absolute inset-0 flex items-center justify-center text-xs font-bold"
                  style={{ color: 'var(--color-text)' }}
                >
                  {heroStats.pct}%
                </div>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--color-accent)' }}>
                  <Flame size={12} /> Momentum
                </div>
                <div className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
                  {heroStats.doneCount}/{heroStats.totalCount} Tasks
                </div>
                <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--color-text-secondary)' }}>
                  <Clock size={11} /> {heroStats.scheduledHrs}h scheduled
                </div>
              </div>
            </div>

            {/* Now / Next Up Spotlight */}
            <div
              className="lg:col-span-5 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
              style={{
                background: 'var(--color-bg)',
                border: '1px solid var(--color-border)',
              }}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                  {heroStats.spotlightLabel}
                </div>
                <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                  {heroStats.spotlightSub}
                </div>
              </div>
              {!todayData.focus && (
                <button
                  type="button"
                  disabled={startingFocus}
                  onClick={() => void handleHeroStartFocus()}
                  className="dp-cta-glow shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
                >
                  <Play size={12} /> Start Focus
                </button>
              )}
            </div>

            {/* 7-Day Mini-Calendar Strip */}
            <div className="lg:col-span-4 flex items-center justify-between gap-1">
              {weekStrip.map((d) => (
                <button
                  key={d.dateStr}
                  type="button"
                  onClick={() => setSelectedDate(d.dateStr)}
                  className="flex-1 py-1.5 px-1 rounded-xl text-center cursor-pointer transition-colors"
                  style={{
                    background: d.isSelected
                      ? 'var(--color-accent)'
                      : d.isToday
                        ? 'color-mix(in srgb, var(--color-accent) 16%, var(--color-bg))'
                        : 'var(--color-bg)',
                    color: d.isSelected ? 'var(--color-on-accent)' : 'var(--color-text)',
                    border: `1px solid ${d.isSelected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                  }}
                >
                  <div
                    className="text-[10px] font-medium"
                    style={{
                      color: d.isSelected ? 'var(--color-on-accent)' : 'var(--color-text-secondary)',
                      opacity: d.isSelected ? 0.85 : 1,
                    }}
                  >
                    {d.dayLabel}
                  </div>
                  <div className="text-xs font-bold mt-0.5">{d.dayNum}</div>
                </button>
              ))}
            </div>
          </div>

          <AiOmnibar
            aiMode={todayData.settings.ai_mode}
            allowCloudCareer={todayData.settings.allow_cloud_career_context}
            externalPrompt={aiExternalPrompt}
            onClearExternalPrompt={() => setAiExternalPrompt(null)}
            onModeChanged={() => void loadToday()}
            onPlanApplied={() => void loadToday()}
          />

          {activeTab === 'today' && (
            <MorningBriefCard
              refreshKey={`${selectedDate}:${todayData.tasks.length}:${todayData.blocks.length}`}
              onFocusStarted={() => void loadToday()}
            />
          )}
        </div>
      )}
      </>
      )}

      {todayData && <GentleNudgeBanner onActionApplied={() => void loadToday()} />}

      {/* Empty-state Demo Seed Prompt */}
      {!loading && todayData && todayData.tasks.length === 0 && todayData.blocks.length === 0 && activeTab === 'today' && (
        <div
          className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2.5 text-xs" style={{ color: 'var(--color-text)' }}>
            <Sparkles size={16} style={{ color: 'var(--color-accent)' }} />
            <span>
              Fresh workspace! Load a removable sample weekday schedule (06:15–22:30, Top-3, Dual YouTube) or press <strong>Ctrl+Shift+K</strong> to add your first task.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setVoiceSetupOpen(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{
                background: 'var(--color-bg)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
            >
              Set up by voice
            </button>
            <button
              onClick={handleLoadDemo}
              className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
            >
              Load Sample Day
            </button>
          </div>
        </div>
      )}

      {/* Active Screen Content */}
      {loading && !todayData ? (
        <div className="flex items-center justify-center py-16 gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <Loader2 size={16} className="animate-spin" /> Loading DayPilot...
        </div>
      ) : !todayData ? (
        <div
          className="rounded-xl p-6 max-w-lg mx-auto my-10 space-y-3 text-center"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <AlertTriangle size={24} className="mx-auto text-amber-400" />
          <div className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Couldn&apos;t connect to the DayPilot backend
          </div>
          <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            {loadError || 'The DayPilot API did not respond.'}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            If Ultron was already running in the background before DayPilot was added, close any running{' '}
            <code>uvicorn</code> / Python server process and relaunch <code>Start Ultron.cmd</code>.
          </p>
          <button
            type="button"
            onClick={() => void loadToday()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      ) : activeTab === 'today' ? (
        sanctuaryActive ? (
          <div className="space-y-4">
            <WeekbookKpiStrip
              data={todayData}
              selectedDate={selectedDate}
              onRefresh={() => void loadToday()}
            />
            <WeekbookOverviewBento
              data={todayData}
              selectedDate={selectedDate}
              todayIso={todayIso}
              onSelectDate={setSelectedDate}
              onRefresh={() => void loadToday()}
              onOpenQuickCapture={() => setCaptureOpen(true)}
              onOpenDebrief={() => setDebriefOpen(true)}
            />
          </div>
        ) : (
          <TodayCockpit
            data={todayData}
            onRefresh={() => void loadToday()}
            onOpenQuickCapture={() => setCaptureOpen(true)}
            coachDock={<CoachDock onApplied={() => void loadToday()} />}
          />
        )
      ) : (
        <Suspense
          fallback={
            <div
              className="flex items-center justify-center py-14 gap-2 text-xs"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <Loader2 size={15} className="animate-spin" /> Loading view...
            </div>
          }
        >
          {activeTab === 'calendar' ? (
            <CalendarView
              todayDate={todayIso}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              onDataChanged={() => void loadToday()}
              onAskAiForDate={(dateStr) =>
                setAiExternalPrompt(
                  `Plan my ideal schedule for ${dateStr} around my open tasks, protected anchors, and energy.`,
                )
              }
            />
          ) : activeTab === 'journal' ? (
            <SanctuaryJournalPage
              todayData={todayData}
              selectedDate={selectedDate}
              todayIso={todayIso}
              onSelectDate={setSelectedDate}
              onRefresh={() => void loadToday()}
            />
          ) : activeTab === 'vision' ? (
            <SanctuaryVisionPage
              onSelectGoal={(goalId) => {
                setSelectedGoalId(goalId);
                setShowClassicGoals(false);
                navigate('/daypilot/goals');
              }}
            />
          ) : activeTab === 'routines' ? (
            <SanctuaryGoalsRoutinesPage
              todayData={todayData}
              selectedDate={selectedDate}
              onRefresh={() => void loadToday()}
              onSpeakGoals={() => setVoiceDrawerOpen(true)}
            />
          ) : activeTab === 'youtube' ? (
            <YouTubeStudio onPushedToToday={() => void loadToday()} />
          ) : activeTab === 'goals' ? (
            sanctuaryActive && !showClassicGoals ? (
              <Sanctuary2027GoalsPage
                initialGoalId={selectedGoalId}
                onOpenClassicGoals={() => setShowClassicGoals(true)}
                onPlannedTask={() => void loadToday()}
              />
            ) : (
              <div className="space-y-3">
                {sanctuaryActive && (
                  <button
                    type="button"
                    onClick={() => setShowClassicGoals(false)}
                    className="dp-glass rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    ← Back to 2027 Goals
                  </button>
                )}
                <GoalsCommitments />
              </div>
            )
          ) : activeTab === 'insights' ? (
            sanctuaryActive && !showDetailedInsights ? (
              <SanctuaryWeeklyInsightsPage
                todayData={todayData}
                selectedDate={selectedDate}
                onOpenDetailedInsights={() => setShowDetailedInsights(true)}
                onRefresh={() => void loadToday()}
              />
            ) : (
              <div className="space-y-3">
                {sanctuaryActive && (
                  <button
                    type="button"
                    onClick={() => setShowDetailedInsights(false)}
                    className="dp-glass rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    ← Back to Weekly Insights
                  </button>
                )}
                <InsightsPanel />
              </div>
            )
          ) : (
            <DayPilotSettings
              onChanged={() => void loadToday()}
              onOpenVoiceSetup={() => setVoiceSetupOpen(true)}
            />
          )}
        </Suspense>
      )}

      <QuickCaptureModal
        open={captureOpen}
        todayDate={selectedDate}
        onClose={() => setCaptureOpen(false)}
        onCaptured={() => void loadToday()}
      />
      {debriefOpen && (
        <Suspense fallback={null}>
          <EveningDebriefModal
            open={debriefOpen}
            localDate={selectedDate}
            onClose={() => setDebriefOpen(false)}
            onCompleted={() => void loadToday()}
          />
        </Suspense>
      )}
      {voiceSetupOpen && (
        <Suspense fallback={null}>
          <VoiceSetupWizard
            open={voiceSetupOpen}
            initialDisplayName={todayData?.settings.display_name ?? ''}
            onClose={() => setVoiceSetupOpen(false)}
            onCompleted={() => void loadToday()}
          />
        </Suspense>
      )}
      <SanctuaryVoiceDrawer
        open={voiceDrawerOpen}
        localDate={selectedDate}
        onClose={() => setVoiceDrawerOpen(false)}
        onApplied={() => void loadToday()}
        onOpenFullHud={() => {
          setVoiceDrawerOpen(false);
          navigate('/ultron');
        }}
      />
      </div>
    </div>
  );
}
