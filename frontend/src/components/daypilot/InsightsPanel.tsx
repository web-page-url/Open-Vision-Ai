import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Activity, Flame, Moon, Users } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { daypilotApi, type InsightsPayload } from '../../lib/daypilotApi';
import { WeeklyScorecardCard } from './WeeklyScorecardCard';
import { ScheduledWeekChart } from './weekbook/ScheduledWeekChart';

export function InsightsPanel() {
  const navigate = useNavigate();
  const [data, setData] = useState<InsightsPayload | null>(null);
  const [morningE, setMorningE] = useState(4);
  const [eveningE, setEveningE] = useState(3);
  const [bedtime, setBedtime] = useState('22:30');
  const [wake, setWake] = useState('06:15');

  const load = useCallback(async () => {
    try {
      const res = await daypilotApi.getInsights(28);
      setData(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load insights');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleLogEnergy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const today = data?.date_to ?? new Date().toISOString().slice(0, 10);
      await daypilotApi.upsertEnergy({
        local_date: today,
        morning_energy: morningE,
        evening_energy: eveningE,
        bedtime_hhmm: bedtime,
        wake_hhmm: wake,
        sleep_min_actual: null,
        notes: '',
      });
      toast.success('Sleep & energy logged');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to log sleep & energy');
    }
  };

  const handleRunCouncilReview = async () => {
    try {
      const [settingsRes, safeInsights] = await Promise.all([
        daypilotApi.getSettings(),
        daypilotApi.getInsights(28, true),
      ]);
      if (settingsRes.settings.ai_mode === 'offline') {
        toast.info(
          'DayPilot AI mode is Offline. Switch to Local Ollama or Cloud Opt-In in Settings to run Council Weekly Review.',
        );
        return;
      }
      const summaryLines = safeInsights.indicators
        .map((m) => `${m.label}: ${m.value ?? 'N/A'} ${m.unit} (n=${m.sample_size}) — ${m.summary}`)
        .join(' | ');
      navigate('/ultron', {
        state: {
          councilPreset: {
            ids: ['jarvis', 'friday', 'edith'],
            topic: `DayPilot Sunday Weekly Review (${safeInsights.date_from} to ${safeInsights.date_to}, career-excluded metrics): ${summaryLines}. Propose balanced adjustments for next week while protecting 7h 45m sleep.`,
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to prepare Council Weekly Review');
    }
  };

  if (!data) return null;

  const chartData = data.energy_series.map((e) => ({
    date: e.local_date.slice(5),
    sleepHours: e.sleep_min_actual ? Number((e.sleep_min_actual / 60).toFixed(2)) : null,
    morning: e.morning_energy,
    evening: e.evening_energy,
  }));

  return (
    <div className="space-y-4">
      <ScheduledWeekChart />
      <WeeklyScorecardCard />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Five Honest Separate Indicators ({data.date_from} → {data.date_to})
          </h2>
          <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            Non-gamified · No collapsed single score · Balance excludes sleep · Sleep sacrifice never rewarded
          </p>
        </div>
        <button
          onClick={() => void handleRunCouncilReview()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          style={{ background: 'var(--color-accent)', color: '#fff' }}
        >
          <Users size={14} /> Run Weekly Review in Council
        </button>
      </div>

      {/* 5 Separate Indicator Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
        {data.indicators.map((m) => (
          <div
            key={m.key}
            className="rounded-xl p-4 space-y-1.5"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                {m.label}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
                n={m.sample_size}
              </span>
            </div>
            <div className="text-2xl font-bold font-mono" style={{ color: m.insufficient_data ? 'var(--color-text-secondary)' : 'var(--color-accent)' }}>
              {m.value !== null ? `${m.value}` : '—'}
              <span className="text-xs font-normal ml-1">{m.unit}</span>
            </div>
            <p className="text-[11px] leading-snug" style={{ color: 'var(--color-text-secondary)' }}>
              {m.summary}
            </p>
          </div>
        ))}
      </div>

      {/* Sleep & Energy Logger + 4-Week Recharts Trend */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div
          className="xl:col-span-8 rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <Activity size={15} style={{ color: 'var(--color-accent)' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              4-Week Sleep Opportunity vs. Energy (1–5)
            </h3>
          </div>
          {chartData.length === 0 ? (
            <p className="text-xs py-10 text-center" style={{ color: 'var(--color-text-secondary)' }}>
              Log today’s sleep & morning/evening energy on the right to start your 4-week recovery curve.
            </p>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                  <YAxis yAxisId="sleep" domain={[0, 10]} tick={{ fontSize: 11, fill: '#38bdf8' }} unit="h" />
                  <YAxis yAxisId="energy" orientation="right" domain={[1, 5]} tick={{ fontSize: 11, fill: '#10b981' }} />
                  <Tooltip />
                  <Line yAxisId="sleep" type="monotone" dataKey="sleepHours" name="Sleep (hrs)" stroke="#38bdf8" strokeWidth={2} dot={{ r: 3 }} />
                  <Line yAxisId="energy" type="monotone" dataKey="morning" name="Morning Energy" stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
                  <Line yAxisId="energy" type="monotone" dataKey="evening" name="Evening Energy" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="xl:col-span-4 space-y-4">
          <form
            onSubmit={(e) => void handleLogEnergy(e)}
            className="rounded-xl p-4 space-y-2.5"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center gap-2">
              <Moon size={15} style={{ color: '#38bdf8' }} />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Log Today’s Sleep & Energy
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--color-text-secondary)' }}>Bedtime</span>
                <input type="time" value={bedtime} onChange={(e) => setBedtime(e.target.value)} className="w-full px-2 py-1 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--color-text-secondary)' }}>Wake</span>
                <input type="time" value={wake} onChange={(e) => setWake(e.target.value)} className="w-full px-2 py-1 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--color-text-secondary)' }}>Morning (1–5)</span>
                <input type="number" min={1} max={5} value={morningE} onChange={(e) => setMorningE(Number(e.target.value))} className="w-full px-2 py-1 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--color-text-secondary)' }}>Evening (1–5)</span>
                <input type="number" min={1} max={5} value={eveningE} onChange={(e) => setEveningE(Number(e.target.value))} className="w-full px-2 py-1 rounded" style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }} />
              </label>
            </div>
            <button
              type="submit"
              className="w-full py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              Save Recovery Log
            </button>
          </form>

          {/* Friction & Procrastination Radar */}
          <div
            className="rounded-xl p-4 space-y-2"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center gap-2">
              <Flame size={15} className="text-amber-400" />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Friction Radar (Postponed ≥ 2×)
              </h3>
            </div>
            {data.friction.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                No high-friction tasks detected.
              </p>
            ) : (
              <div className="space-y-1.5">
                {data.friction.map((f) => (
                  <div key={f.task_id} className="p-2 rounded-lg text-xs" style={{ background: 'var(--color-bg)' }}>
                    <div className="font-medium" style={{ color: 'var(--color-text)' }}>
                      {f.title}{' '}
                      <span className="text-amber-400">({f.postpone_count}×)</span>
                    </div>
                    {f.delay_reason && (
                      <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                        Reason: {f.delay_reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
