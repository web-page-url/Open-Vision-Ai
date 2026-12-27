import { useState } from 'react';
import { Volume2, Trash2, Sparkles, X } from 'lucide-react';

export interface CustomPersonaDraft {
  id: string;
  name: string;
  tagline: string;
  accent_hex: string;
  wake_words: string;
  voice_en: string;
  pitch: string;
  rate: string;
  fx_amount: number;
  sapi_gender: 'Male' | 'Female';
  system_prompt: string;
  greeting: string;
  custom?: boolean;
}

const VOICE_OPTIONS = [
  { value: 'en-US-ChristopherNeural', label: 'Christopher (US Male — Deep)' },
  { value: 'en-GB-RyanNeural', label: 'Ryan (UK Male — Crisp)' },
  { value: 'en-IE-EmilyNeural', label: 'Emily (Irish Female — Warm)' },
  { value: 'en-US-AriaNeural', label: 'Aria (US Female — Bright)' },
  { value: 'en-GB-SoniaNeural', label: 'Sonia (UK Female — Poised)' },
  { value: 'en-US-GuyNeural', label: 'Guy (US Male — Calm)' },
];

const DEFAULT_DRAFT: CustomPersonaDraft = {
  id: '',
  name: '',
  tagline: 'Custom tactical AI assistant',
  accent_hex: '#00d2ff',
  wake_words: '',
  voice_en: 'en-US-AriaNeural',
  pitch: '+0Hz',
  rate: '+0%',
  fx_amount: 0.35,
  sapi_gender: 'Female',
  system_prompt:
    'You are a concise, loyal, and technically sharp personal AI assistant.',
  greeting: 'Online and ready.',
};

type Props = {
  initial?: Partial<CustomPersonaDraft>;
  onClose: () => void;
  onSaved?: (persona: Record<string, unknown>) => void;
  onDeleted?: (personaId: string) => void;
};

export function slugifyPersonaId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function PersonaStudioModal({
  initial,
  onClose,
  onSaved,
  onDeleted,
}: Props) {
  const [draft, setDraft] = useState<CustomPersonaDraft>({
    ...DEFAULT_DRAFT,
    ...initial,
  });
  const [busy, setBusy] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const effectiveId = (draft.id || slugifyPersonaId(draft.name)).trim();

  const handleSave = async () => {
    setError(null);
    setNotice(null);
    if (!draft.name.trim()) {
      setError('Persona name is required.');
      return;
    }
    if (!/^[a-z0-9_-]{2,32}$/.test(effectiveId)) {
      setError('ID must be 2–32 lowercase letters, digits, hyphens, or underscores.');
      return;
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(draft.accent_hex)) {
      setError('Accent color must be a valid 6-digit hex color.');
      return;
    }
    const wakeList = (draft.wake_words || draft.name)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setBusy(true);
    try {
      const res = await fetch('/v1/ultron/personas/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: effectiveId,
          name: draft.name.trim(),
          tagline: draft.tagline.trim() || 'Custom AI assistant',
          accent_hex: draft.accent_hex,
          wake_words: wakeList,
          voice_en: draft.voice_en,
          pitch: draft.pitch,
          rate: draft.rate,
          fx_amount: draft.fx_amount,
          sapi_gender: draft.sapi_gender,
          system_prompt: draft.system_prompt.trim(),
          greeting: draft.greeting.trim() || `${draft.name.trim()} online.`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'Failed to save persona');
      }
      setNotice(`Saved persona "${draft.name.trim()}".`);
      onSaved?.(data.persona);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save persona');
    } finally {
      setBusy(false);
    }
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setError(null);
    try {
      const res = await fetch('/v1/ultron/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: draft.greeting || `${draft.name || 'Custom AI'} online and ready.`,
          persona: effectiveId || undefined,
        }),
      });
      if (!res.ok) throw new Error('Voice preview unavailable');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice preview failed');
    } finally {
      setTestingVoice(false);
    }
  };

  const handleDelete = async () => {
    if (!effectiveId || !draft.custom) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/v1/ultron/personas/${encodeURIComponent(effectiveId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to delete persona');
      onDeleted?.(effectiveId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete persona');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Custom Persona Studio"
        className="w-full max-w-xl rounded-2xl border border-border bg-surface-1 text-text-primary shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <Sparkles size={18} style={{ color: draft.accent_hex }} />
            <h2 className="text-base font-semibold">Custom Persona Studio</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Persona Studio"
            className="p-1.5 rounded-lg hover:bg-surface-2 text-text-muted"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">Persona Name</span>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Athena"
              className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">ID Slug</span>
            <input
              type="text"
              value={draft.id}
              onChange={(e) => setDraft({ ...draft, id: e.target.value })}
              placeholder={slugifyPersonaId(draft.name) || 'athena'}
              className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">Accent & Hologram Color</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={draft.accent_hex}
                onChange={(e) => setDraft({ ...draft, accent_hex: e.target.value })}
                className="h-9 w-12 rounded cursor-pointer border border-border bg-transparent"
              />
              <input
                type="text"
                value={draft.accent_hex}
                onChange={(e) => setDraft({ ...draft, accent_hex: e.target.value })}
                className="w-full rounded-lg border border-border bg-surface-2 px-2 py-2 text-xs font-mono"
              />
            </div>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">Sentinel Geometry</span>
            <select
              value={draft.sapi_gender}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  sapi_gender: e.target.value as 'Male' | 'Female',
                })
              }
              className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              <option value="Female">Female Hologram</option>
              <option value="Male">Male Hologram</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">
              Metallic FX ({Math.round(draft.fx_amount * 100)}%)
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={draft.fx_amount}
              onChange={(e) =>
                setDraft({ ...draft, fx_amount: Number(e.target.value) })
              }
              className="w-full accent-accent mt-2"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">Voice Model (Edge Neural)</span>
            <select
              value={draft.voice_en}
              onChange={(e) => setDraft({ ...draft, voice_en: e.target.value })}
              className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-text-muted">Wake Words (comma-separated)</span>
            <input
              type="text"
              value={draft.wake_words}
              onChange={(e) => setDraft({ ...draft, wake_words: e.target.value })}
              placeholder="Athena, Hey Athena"
              className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="text-text-muted">Greeting</span>
          <input
            type="text"
            value={draft.greeting}
            onChange={(e) => setDraft({ ...draft, greeting: e.target.value })}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
          />
        </label>

        <label className="block space-y-1 text-xs">
          <span className="text-text-muted">System Personality Prompt</span>
          <textarea
            rows={3}
            value={draft.system_prompt}
            onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
          />
        </label>

        {error && (
          <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
            {notice}
          </p>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-border">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTestVoice}
              disabled={testingVoice}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium hover:bg-surface-3 disabled:opacity-50"
            >
              <Volume2 size={14} />
              {testingVoice ? 'Playing…' : 'Test Voice'}
            </button>
            {draft.custom && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/20"
              >
                <Trash2 size={14} />
                Delete
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-xs text-text-muted hover:text-text-primary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={busy}
              className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save Persona'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
