import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi } from '../../../lib/daypilotApi';

interface SanctuaryVoiceDrawerProps {
  open: boolean;
  localDate: string;
  onClose: () => void;
  onApplied: () => void;
  onOpenFullHud: () => void;
}

type SpeechRecCtor = new () => {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const QUICK_PROMPTS = [
  'Log 1 glass of water',
  "I'm feeling great today",
  'Top 3: Ship my main deliverable',
  'Journal: Feeling focused and steady today',
  'Plan my afternoon',
];

export function SanctuaryVoiceDrawer({
  open,
  localDate,
  onClose,
  onApplied,
  onOpenFullHud,
}: SanctuaryVoiceDrawerProps) {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const recRef = useRef<InstanceType<SpeechRecCtor> | null>(null);

  const speak = useCallback(
    (text: string) => {
      if (!speakReplies || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 1.02;
        window.speechSynthesis.speak(u);
      } catch {
        // ignore synthesis errors
      }
    },
    [speakReplies],
  );

  const stopMic = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopMic();
    }
    return () => stopMic();
  }, [open, stopMic]);

  const submitUtterance = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      setBusy(true);
      setReply(null);
      try {
        const lower = text.toLowerCase();
        // Fast-path hydration
        if (/\b(water|glass|glasses|hydrat)\b/.test(lower)) {
          const numMatch = lower.match(/\b(\d+)\b/);
          const delta = numMatch ? Math.min(8, Math.max(1, Number(numMatch[1]))) : 1;
          const res = await daypilotApi.updateWellness({
            local_date: localDate,
            hydration_delta: delta,
          });
          const msg = `Logged +${delta} glass${delta === 1 ? '' : 'es'} of water (${res.checkin.hydration_glasses}/8 today).`;
          setReply(msg);
          speak(msg);
          setTranscript('');
          onApplied();
          return;
        }

        // Fast-path mood check-in
        const moodMatch = lower.match(/\b(rough|low|okay|good|great)\b/);
        if (moodMatch && /\b(feel|feeling|mood|check)\b/.test(lower)) {
          const mood = moodMatch[1] as 'rough' | 'low' | 'okay' | 'good' | 'great';
          await daypilotApi.updateWellness({ local_date: localDate, mood });
          const msg = `Checked in as ${mood} today.`;
          setReply(msg);
          speak(msg);
          setTranscript('');
          onApplied();
          return;
        }

        const res = await daypilotApi.runCoach({ prompt: text });
        const msg = res.reply || res.message || 'Updated your DayPilot schedule.';
        setReply(msg);
        speak(msg.slice(0, 220));
        setTranscript('');
        onApplied();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Voice command failed');
      } finally {
        setBusy(false);
      }
    },
    [busy, localDate, onApplied, speak],
  );

  const toggleMic = () => {
    if (listening) {
      stopMic();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      toast.info('Browser mic recognition unavailable — type your request below.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (ev) => {
        let combined = '';
        let isFinal = false;
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          combined += r[0]?.transcript ?? '';
          if (r.isFinal) isFinal = true;
        }
        setTranscript(combined.trim());
        if (isFinal && combined.trim()) {
          stopMic();
          void submitUtterance(combined.trim());
        }
      };
      rec.onerror = () => {
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
      };
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      toast.error('Could not start microphone');
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Talk through your week"
      className="fixed bottom-5 left-1/2 z-40 w-[min(94vw,560px)] -translate-x-1/2 dp-glass rounded-3xl p-4 space-y-3"
      style={{
        border: '1px solid color-mix(in srgb, var(--color-accent) 42%, var(--dp-glass-border))',
        boxShadow: '0 24px 60px -12px rgba(0, 0, 0, 0.55)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-full"
            style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
          >
            <AudioLines size={14} />
          </span>
          <div>
            <div className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
              Talk through your week
            </div>
            <div className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
              {listening
                ? 'Listening… speak naturally'
                : busy
                  ? 'Updating your Sanctuary…'
                  : 'Speak or type a task, water log, mood, or plan'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenFullHud}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium cursor-pointer"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            Full Voice HUD <ExternalLink size={10} />
          </button>
          <button
            type="button"
            aria-label={speakReplies ? 'Mute spoken replies' : 'Unmute spoken replies'}
            onClick={() => setSpeakReplies((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-full cursor-pointer"
            style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
          >
            {speakReplies ? <Volume2 size={13} /> : <VolumeX size={13} />}
          </button>
          <button
            type="button"
            aria-label="Close voice drawer"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full cursor-pointer"
            style={{ border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' }}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Live Input + Mic Row */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitUtterance(transcript);
        }}
        className="flex items-center gap-2 rounded-2xl px-2.5 py-1.5"
        style={{
          background: 'var(--color-input-bg)',
          border: '1px solid var(--color-border)',
        }}
      >
        <button
          type="button"
          onClick={toggleMic}
          aria-label={listening ? 'Stop listening' : 'Start listening'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition"
          style={{
            background: listening ? '#ef4444' : 'var(--color-accent)',
            color: listening ? '#ffffff' : 'var(--color-on-accent)',
          }}
        >
          {listening ? <MicOff size={14} /> : <Mic size={14} />}
        </button>
        <input
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder={listening ? 'Listening…' : 'e.g. "Add edit AI short at 6pm" or "Log 2 glasses of water"'}
          className="flex-1 min-w-0 bg-transparent text-xs outline-none"
          style={{ color: 'var(--color-text)' }}
        />
        <button
          type="submit"
          disabled={busy || !transcript.trim()}
          aria-label="Send voice command"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer disabled:opacity-45"
          style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)' }}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowUp size={14} />}
        </button>
      </form>

      {/* Quick Chips */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={busy}
            onClick={() => void submitUtterance(q)}
            className="rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition disabled:opacity-45"
            style={{
              background: 'var(--color-accent-subtle)',
              color: 'var(--color-accent)',
              border: '1px solid color-mix(in srgb, var(--color-accent) 28%, transparent)',
            }}
          >
            {q}
          </button>
        ))}
      </div>

      {reply && (
        <div
          className="rounded-2xl px-3 py-2 text-xs leading-relaxed"
          style={{
            background: 'var(--color-bg)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        >
          {reply}
        </div>
      )}
    </div>
  );
}
