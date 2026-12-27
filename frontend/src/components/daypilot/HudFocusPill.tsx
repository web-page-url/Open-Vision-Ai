import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Pause, Play, Timer } from 'lucide-react';
import {
  computeLiveFocusSeconds,
  daypilotApi,
  formatSecMMSS,
  type FocusSession,
} from '../../lib/daypilotApi';

/** Subtle dark-glass DayPilot Focus Timer badge shown on /ultron only when active. */
export function HudFocusPill() {
  const navigate = useNavigate();
  const [focus, setFocus] = useState<FocusSession | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await daypilotApi.getFocus();
        if (active) setFocus(res.focus);
      } catch {
        /* ignore if server unavailable */
      }
    };
    void poll();
    const pollId = window.setInterval(poll, 15000);
    const onRefresh = () => void poll();
    window.addEventListener('daypilot:refresh', onRefresh);
    return () => {
      active = false;
      window.clearInterval(pollId);
      window.removeEventListener('daypilot:refresh', onRefresh);
    };
  }, []);

  useEffect(() => {
    if (!focus || focus.status !== 'running') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [focus]);

  if (!focus || (focus.status !== 'running' && focus.status !== 'paused')) {
    return null;
  }

  const { remainingSec } = computeLiveFocusSeconds(focus, nowMs);

  const togglePause = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await daypilotApi.actionFocus(
        focus.status === 'running' ? 'pause' : 'resume',
        focus.id,
      );
      setFocus(res.focus);
      setNowMs(Date.now());
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      onClick={() => navigate('/daypilot')}
      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs cursor-pointer select-none"
      style={{
        background: 'rgba(10, 14, 24, 0.72)',
        backdropFilter: 'blur(12px)',
        border: '1px solid rgba(56, 189, 248, 0.35)',
        color: '#e2e8f0',
      }}
      title="Open DayPilot Today Cockpit"
    >
      <Timer size={13} className="text-sky-400 shrink-0" />
      <span className="font-mono font-semibold text-sky-300">
        {formatSecMMSS(remainingSec)}
      </span>
      <span className="max-w-[140px] truncate text-slate-300">{focus.label}</span>
      <button
        type="button"
        onClick={togglePause}
        className="p-1 rounded-full hover:bg-white/10 cursor-pointer"
        title={focus.status === 'running' ? 'Pause focus' : 'Resume focus'}
      >
        {focus.status === 'running' ? <Pause size={11} /> : <Play size={11} />}
      </button>
    </div>
  );
}
