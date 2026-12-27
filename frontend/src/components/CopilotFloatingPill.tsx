import { useState } from 'react';
import {
  AudioLines,
  Check,
  Loader2,
  Mic,
  MicOff,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  Square,
  Timer,
  X,
} from 'lucide-react';
import type { CopilotActionCard } from '../lib/copilotStore';

export interface ActiveFocusSummary {
  id: string;
  label: string;
  status: 'running' | 'paused';
  remaining_sec: number;
}

export interface CopilotFloatingPillProps {
  personaName: string;
  listening: boolean;
  streaming: boolean;
  speaking: boolean;
  paused: boolean;
  liveVoiceActive?: boolean;
  interimTranscript: string;
  statusText: string;
  pendingAction: CopilotActionCard | null;
  activeFocus?: ActiveFocusSummary | null;
  onTogglePause: () => void;
  onStopSpeaking: () => void;
  onOpenDrawer: () => void;
  onEndLiveVoice: () => void;
  onApplyAction: (card: CopilotActionCard) => void;
  onDismissAction: (card: CopilotActionCard) => void;
  onToggleFocus?: () => void;
  onParkDistraction?: (text: string) => void;
}

function fmtMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function CopilotFloatingPill({
  personaName,
  listening,
  streaming,
  speaking,
  paused,
  liveVoiceActive = true,
  interimTranscript,
  statusText,
  pendingAction,
  activeFocus,
  onTogglePause,
  onStopSpeaking,
  onOpenDrawer,
  onEndLiveVoice,
  onApplyAction,
  onDismissAction,
  onToggleFocus,
  onParkDistraction,
}: CopilotFloatingPillProps) {
  const [parkingOpen, setParkingOpen] = useState(false);
  const [parkText, setParkText] = useState('');

  const phaseLabel = speaking
    ? 'Speaking'
    : streaming
      ? 'Thinking'
      : !liveVoiceActive && activeFocus
        ? 'Focus'
        : paused
          ? 'Paused'
          : listening
            ? 'Listening'
            : 'Live Voice';

  const displayLine = interimTranscript
    ? `"${interimTranscript}"`
    : statusText || `${personaName} is listening across pages · say "Open Calendar" or ask anything`;

  return (
    <div
      role="status"
      aria-label="Live Voice Copilot"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100vw-2rem)] max-w-[540px] rounded-2xl shadow-2xl overflow-hidden backdrop-blur-md"
      style={{
        background: 'color-mix(in srgb, var(--color-bg-secondary) 94%, transparent)',
        border: '1px solid color-mix(in srgb, var(--color-accent) 45%, var(--color-border))',
        boxShadow: '0 10px 36px color-mix(in srgb, var(--color-accent) 20%, rgba(0,0,0,0.45))',
        color: 'var(--color-text)',
      }}
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        {/* Live status badge */}
        <div
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] font-semibold shrink-0"
          style={{
            background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)',
            color: 'var(--color-accent)',
          }}
        >
          {streaming ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <AudioLines size={12} className={listening || speaking ? 'animate-pulse' : ''} />
          )}
          <span>{phaseLabel}</span>
        </div>

        {/* Live transcript or status line */}
        <p
          className="flex-1 min-w-0 text-xs truncate"
          style={{ color: interimTranscript ? 'var(--color-text)' : 'var(--color-text-secondary)' }}
          title={displayLine}
        >
          {displayLine}
        </p>

        {/* Quick controls */}
        <div className="flex items-center gap-1 shrink-0">
          {speaking && (
            <button
              type="button"
              onClick={onStopSpeaking}
              title="Stop speaking"
              aria-label="Stop speaking"
              className="p-1.5 rounded-lg cursor-pointer transition-colors"
              style={{
                background: 'color-mix(in srgb, var(--color-accent) 14%, transparent)',
                color: 'var(--color-accent)',
              }}
            >
              <Square size={13} />
            </button>
          )}

          <button
            type="button"
            onClick={onTogglePause}
            title={paused ? 'Resume listening' : 'Pause listening'}
            aria-label={paused ? 'Resume listening' : 'Pause listening'}
            className="p-1.5 rounded-lg cursor-pointer transition-colors"
            style={{
              background: paused
                ? 'var(--color-bg-tertiary)'
                : 'color-mix(in srgb, var(--color-accent) 14%, transparent)',
              color: paused ? 'var(--color-text-secondary)' : 'var(--color-accent)',
            }}
          >
            {paused ? <MicOff size={14} /> : <Mic size={14} />}
          </button>

          <button
            type="button"
            onClick={onOpenDrawer}
            title="Open AI Copilot drawer"
            aria-label="Open AI Copilot drawer"
            className="p-1.5 rounded-lg cursor-pointer transition-colors"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <PanelRightOpen size={14} />
          </button>

          <button
            type="button"
            onClick={onEndLiveVoice}
            title="End Live Voice (Alt+L)"
            aria-label="End Live Voice"
            className="p-1.5 rounded-lg cursor-pointer transition-colors"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Live Focus Timer & Distraction Parking micro-strip (Plan 18 #1) */}
      {activeFocus && (
        <div
          className="flex items-center justify-between gap-2 px-3.5 py-1.5 text-xs"
          style={{
            background: 'color-mix(in srgb, var(--color-accent) 9%, var(--color-bg-tertiary))',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Timer size={12} style={{ color: 'var(--color-accent)' }} className="shrink-0" />
            <span className="font-mono font-bold shrink-0" style={{ color: 'var(--color-accent)' }}>
              {fmtMMSS(activeFocus.remaining_sec)}
            </span>
            <span className="truncate text-[11px]">{activeFocus.label}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onToggleFocus && (
              <button
                type="button"
                onClick={onToggleFocus}
                title={activeFocus.status === 'running' ? 'Pause focus timer' : 'Resume focus timer'}
                aria-label={activeFocus.status === 'running' ? 'Pause focus timer' : 'Resume focus timer'}
                className="p-1 rounded-md cursor-pointer"
                style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)' }}
              >
                {activeFocus.status === 'running' ? <Pause size={11} /> : <Play size={11} />}
              </button>
            )}
            {onParkDistraction && (
              <button
                type="button"
                onClick={() => setParkingOpen((v) => !v)}
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md text-[10px] font-medium cursor-pointer"
                style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-secondary)' }}
              >
                <Plus size={10} />
                Park distraction
              </button>
            )}
          </div>
        </div>
      )}

      {parkingOpen && onParkDistraction && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = parkText.trim();
            if (!clean) return;
            onParkDistraction(clean);
            setParkText('');
            setParkingOpen(false);
          }}
          className="flex items-center gap-1.5 px-3.5 py-2"
          style={{
            background: 'var(--color-bg-tertiary)',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          <input
            type="text"
            value={parkText}
            onChange={(e) => setParkText(e.target.value)}
            placeholder="Park distraction & stay in flow…"
            className="flex-1 bg-transparent text-xs outline-none"
            style={{ color: 'var(--color-text)' }}
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            Park
          </button>
        </form>
      )}

      {/* Inline micro-action bar when AI proposed a DayPilot action while drawer is closed */}
      {pendingAction && pendingAction.status === 'pending' && (
        <div
          className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
          style={{
            background: 'var(--color-bg-tertiary)',
            borderTop: '1px solid var(--color-border)',
          }}
        >
          <span className="truncate font-medium">
            {pendingAction.title}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onApplyAction(pendingAction)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <Check size={11} />
              {pendingAction.action_type === 'propose_day_plan' ? 'Apply Plan' : 'Apply'}
            </button>
            <button
              type="button"
              onClick={() => onDismissAction(pendingAction)}
              className="px-2 py-1 rounded-lg text-[11px] cursor-pointer"
              style={{
                background: 'var(--color-bg-secondary)',
                color: 'var(--color-text-secondary)',
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
