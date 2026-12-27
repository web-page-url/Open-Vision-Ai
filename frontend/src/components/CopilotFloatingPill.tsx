import {
  AudioLines,
  Check,
  Loader2,
  Mic,
  MicOff,
  PanelRightOpen,
  Square,
  X,
} from 'lucide-react';
import type { CopilotActionCard } from '../lib/copilotStore';

export interface CopilotFloatingPillProps {
  personaName: string;
  listening: boolean;
  streaming: boolean;
  speaking: boolean;
  paused: boolean;
  interimTranscript: string;
  statusText: string;
  pendingAction: CopilotActionCard | null;
  onTogglePause: () => void;
  onStopSpeaking: () => void;
  onOpenDrawer: () => void;
  onEndLiveVoice: () => void;
  onApplyAction: (card: CopilotActionCard) => void;
  onDismissAction: (card: CopilotActionCard) => void;
}

export function CopilotFloatingPill({
  personaName,
  listening,
  streaming,
  speaking,
  paused,
  interimTranscript,
  statusText,
  pendingAction,
  onTogglePause,
  onStopSpeaking,
  onOpenDrawer,
  onEndLiveVoice,
  onApplyAction,
  onDismissAction,
}: CopilotFloatingPillProps) {
  const phaseLabel = speaking
    ? 'Speaking'
    : streaming
      ? 'Thinking'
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
