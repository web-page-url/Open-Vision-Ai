import { useState } from 'react';
import { ChevronLeft, Loader2, Mic, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi } from '../../../lib/daypilotApi';

interface VoiceSetupWizardProps {
  open: boolean;
  initialDisplayName?: string;
  onClose: () => void;
  onCompleted: () => void;
}

const QUESTIONS = [
  { key: 'name', q: 'What should DayPilot call you?', hint: 'e.g. Anubhav' },
  {
    key: 'hours',
    q: 'When do you wake and sleep?',
    hint: 'e.g. Wake 6:30 am, sleep 10:30 pm',
  },
  {
    key: 'pro',
    q: 'What are your top career or YouTube goals?',
    hint: 'Separate goals with commas',
  },
  {
    key: 'personal',
    q: 'And your personal or health goals?',
    hint: 'e.g. Run 5k, Read 12 books',
  },
  {
    key: 'habits',
    q: 'Which daily habits should bloom in your Habit Garden?',
    hint: 'e.g. Morning walk, Stretch, Journal',
  },
  {
    key: 'tasks',
    q: 'Any starter tasks to put on today’s schedule?',
    hint: 'e.g. Film intro hook, Review sprint board',
  },
] as const;

function splitList(raw: string): string[] {
  return raw
    .split(/,| and /i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseHhmmFromPhrase(phrase: string, keyword: 'wake' | 'sleep'): string | null {
  const m = phrase.match(
    new RegExp(`${keyword}[^0-9]*(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?`, 'i'),
  );
  if (!m) return null;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2] || '0', 10);
  const meridiem = (m[3] || '').toLowerCase();
  if (meridiem === 'pm' && hh < 12) hh += 12;
  if (meridiem === 'am' && hh === 12) hh = 0;
  if (!meridiem && keyword === 'sleep' && hh < 12) hh += 12;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function localIsoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function VoiceSetupWizard({
  open,
  initialDisplayName = '',
  onClose,
  onCompleted,
}: VoiceSetupWizardProps) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({ name: initialDisplayName });
  const [input, setInput] = useState(initialDisplayName);
  const [listening, setListening] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const current = QUESTIONS[step];

  const startVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        interimResults: boolean;
        lang: string;
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
        onend: (() => void) | null;
        onerror: (() => void) | null;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        interimResults: boolean;
        lang: string;
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
        onend: (() => void) | null;
        onerror: (() => void) | null;
        start: () => void;
      };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      toast.info('Voice dictation is unavailable in this browser — type your answer instead.');
      return;
    }
    const rec = new SR();
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i += 1) {
        text += e.results[i][0].transcript;
      }
      setInput(text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      toast.info('Could not hear that — try typing instead.');
    };
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const applyAll = async (finalAnswers: Record<string, string>) => {
    setSaving(true);
    try {
      const displayName = (finalAnswers.name || '').trim();
      const wake = parseHhmmFromPhrase(finalAnswers.hours || '', 'wake');
      const sleep = parseHhmmFromPhrase(finalAnswers.hours || '', 'sleep');
      const settingsPatch: Record<string, unknown> = {};
      if (displayName) settingsPatch.display_name = displayName;
      if (wake) settingsPatch.wake_hhmm = wake;
      if (sleep) settingsPatch.bedtime_hhmm = sleep;
      if (Object.keys(settingsPatch).length > 0) {
        await daypilotApi.patchSettings(settingsPatch);
      }

      const proGoals = splitList(finalAnswers.pro || '').slice(0, 3);
      for (const title of proGoals) {
        await daypilotApi.createGoal({
          area: /youtube|video|channel|film/i.test(title) ? 'youtube_ai' : 'career',
          title,
          cover_image: /youtube|video|channel|film/i.test(title) ? 'film' : 'studio',
          milestones: [`Start: ${title}`, `Complete first milestone for ${title}`],
        });
      }

      const personalGoals = splitList(finalAnswers.personal || '').slice(0, 3);
      for (const title of personalGoals) {
        const isHealth = /run|gym|walk|health|sleep|workout|marathon/i.test(title);
        const isBook = /read|book|learn|course/i.test(title);
        await daypilotApi.createGoal({
          area: isHealth ? 'health' : isBook ? 'learning' : 'family',
          title,
          cover_image: isHealth ? 'run' : isBook ? 'books' : 'travel',
          milestones: [`First step: ${title}`],
        });
      }

      const habits = splitList(finalAnswers.habits || '').slice(0, 4);
      for (const h of habits) {
        await daypilotApi.createHabit(h, 15);
      }

      const todayIso = localIsoToday();
      const tasks = splitList(finalAnswers.tasks || '').slice(0, 4);
      for (const title of tasks) {
        await daypilotApi.createTask({
          title,
          pillar: /youtube|film|video|edit/i.test(title) ? 'youtube' : 'life',
          priority_tier: 'core',
          scheduled_date: todayIso,
          estimated_min: 30,
        });
      }

      toast.success(
        displayName
          ? `Your DayPilot planner is ready, ${displayName}!`
          : 'Your DayPilot planner is configured!',
      );
      window.dispatchEvent(new Event('daypilot:refresh'));
      onCompleted();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Setup could not complete');
    } finally {
      setSaving(false);
    }
  };

  const handleNext = () => {
    const nextAnswers = { ...answers, [current.key]: input.trim() };
    setAnswers(nextAnswers);
    if (step < QUESTIONS.length - 1) {
      const nextStep = step + 1;
      setStep(nextStep);
      setInput(nextAnswers[QUESTIONS[nextStep].key] || '');
    } else {
      void applyAll(nextAnswers);
    }
  };

  const handleBack = () => {
    if (step === 0) return;
    const prevStep = step - 1;
    setStep(prevStep);
    setInput(answers[QUESTIONS[prevStep].key] || '');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Set up DayPilot by voice"
    >
      <div
        className="dp-glass w-full max-w-lg rounded-[22px] p-6 space-y-4"
        style={{ background: 'var(--color-surface)' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles size={16} style={{ color: 'var(--color-accent)' }} />
            <h2 className="font-editorial text-2xl italic" style={{ color: 'var(--color-text)' }}>
              Set up by voice
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close voice setup"
            onClick={onClose}
            className="cursor-pointer"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex gap-1.5">
          {QUESTIONS.map((q, i) => (
            <span
              key={q.key}
              className="h-1.5 flex-1 rounded-full transition-all"
              style={{
                background: i <= step ? 'var(--color-accent)' : 'var(--color-border)',
              }}
            />
          ))}
        </div>

        <div>
          <p
            className="text-[10px] font-semibold uppercase tracking-[0.22em]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            Question {step + 1} of {QUESTIONS.length}
          </p>
          <h3
            className="mt-1.5 font-editorial text-2xl italic leading-snug"
            style={{ color: 'var(--color-text)' }}
          >
            {current.q}
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Answer by voice"
            onClick={startVoice}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full cursor-pointer transition"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
              boxShadow: listening ? '0 0 0 6px var(--color-accent-subtle)' : 'none',
            }}
          >
            <Mic size={18} />
          </button>
          <input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleNext();
            }}
            placeholder={current.hint}
            aria-label={current.q}
            className="flex-1 min-w-0 rounded-xl px-3.5 py-2.5 text-sm outline-none"
            style={{
              background: 'var(--color-input-bg)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
            }}
          />
        </div>

        {listening && (
          <p className="text-xs font-medium" style={{ color: 'var(--color-accent)' }}>
            Listening…
          </p>
        )}

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            disabled={step === 0 || saving}
            onClick={handleBack}
            className="inline-flex items-center gap-1 rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer disabled:opacity-40"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            <ChevronLeft size={14} /> Back
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setInput('');
              handleNext();
            }}
            className="rounded-full px-3.5 py-2 text-xs font-medium cursor-pointer"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
          >
            Skip
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleNext}
            className="ml-auto inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            {step === QUESTIONS.length - 1 ? 'Build my planner' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
