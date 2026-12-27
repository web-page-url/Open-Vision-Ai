import { useEffect, useState } from 'react';
import { Loader2, Play, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { authHeaders, getBase } from '../../lib/api';

interface RoutineItem {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  builtin?: boolean;
  steps: Array<{ type: string; args: Record<string, unknown> }>;
}

export function VoiceMacrosCard() {
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [durationMin, setDurationMin] = useState(45);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await fetch(`${getBase()}/v1/ultron/routines`, { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.routines)) setRoutines(data.routines);
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRun = async (id: string, label: string) => {
    try {
      const res = await fetch(`${getBase()}/v1/ultron/routines/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ confirmed: true }),
      });
      if (!res.ok) throw new Error(`Routine failed (${res.status})`);
      toast.success(`Ran macro: ${label}`);
      window.dispatchEvent(new Event('daypilot:refresh'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to run macro');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !trigger.trim()) return;
    setBusy(true);
    try {
      const slug = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || `macro-${Date.now().toString(36)}`;
      const res = await fetch(`${getBase()}/v1/ultron/routines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          id: slug,
          name: name.trim(),
          description: `Voice macro triggered by "${trigger.trim()}"`,
          triggers: [trigger.trim().toLowerCase()],
          steps: [
            { type: 'daypilot.focus.pause', args: {} },
            {
              type: 'daypilot.block.start',
              args: {
                title: blockTitle.trim() || name.trim(),
                duration_min: durationMin,
                category: 'life',
              },
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      setName('');
      setTrigger('');
      setBlockTitle('');
      toast.success('Custom voice macro saved!');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save voice macro');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-xl p-4 space-y-3"
      style={{
        background: 'var(--color-bg-secondary)',
        border: '1px solid var(--color-border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={15} style={{ color: 'var(--color-accent)' }} />
          <h3 className="text-sm font-semibold">Custom Voice Macros &amp; Routines</h3>
        </div>
        <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
          {routines.length} active
        </span>
      </div>

      <div className="space-y-1.5">
        {routines.map((r) => (
          <div
            key={r.id}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
            style={{
              background: 'var(--color-bg-tertiary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div className="min-w-0">
              <div className="font-semibold truncate">{r.name}</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                Say: {r.triggers.map((t) => `"${t}"`).join(', ') || r.id}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRun(r.id, r.name)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer shrink-0"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <Play size={10} />
              Run
            </button>
          </div>
        ))}
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Macro name (e.g. Walk Reset)"
          className="rounded-lg px-2.5 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />
        <input
          type="text"
          value={trigger}
          onChange={(e) => setTrigger(e.target.value)}
          placeholder='Trigger phrase (e.g. "taking a walk")'
          className="rounded-lg px-2.5 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />
        <input
          type="text"
          value={blockTitle}
          onChange={(e) => setBlockTitle(e.target.value)}
          placeholder="Calendar block title"
          className="rounded-lg px-2.5 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={15}
            max={180}
            value={durationMin}
            onChange={(e) => setDurationMin(Number(e.target.value) || 45)}
            className="w-16 rounded-lg px-2 py-1.5 text-xs outline-none"
            style={{
              background: 'var(--color-bg-tertiary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          />
          <button
            type="submit"
            disabled={busy || !name.trim() || !trigger.trim()}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
