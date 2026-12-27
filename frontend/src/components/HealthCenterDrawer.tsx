import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, Cpu, RefreshCw, ShieldCheck, X } from 'lucide-react';

export interface FullHealthSnapshot {
  ok: boolean;
  daemon: { pid: number };
  brain: { mode?: string; provider?: string; local_model?: string };
  daypilot: {
    ok: boolean;
    integrity?: string;
    tasks?: number;
    blocks?: number;
    last_backup_utc?: string | null;
  };
  rag: { folders?: number; files?: number; chunks?: number };
  screen_memory: { enabled: boolean; ttl_hours?: number };
  routines: { count: number };
}

type Props = {
  onClose: () => void;
};

export function HealthCenterDrawer({ onClose }: Props) {
  const [health, setHealth] = useState<FullHealthSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/v1/ultron/health/full${fresh ? '?fresh=true' : ''}`);
      if (res.ok) {
        setHealth(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runBackup = async () => {
    setActionMsg('Running DayPilot SQLite backup…');
    try {
      const res = await fetch('/v1/daypilot/backup', { method: 'POST' });
      setActionMsg(res.ok ? 'Backup complete & verified.' : 'Backup failed.');
      await load(true);
    } catch {
      setActionMsg('Backup request failed.');
    }
  };

  const freeVram = async () => {
    setActionMsg('Freeing Ollama VRAM…');
    try {
      const res = await fetch('/v1/ultron/vram/free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      setActionMsg(res.ok ? 'GPU VRAM cleared.' : 'Free VRAM unavailable.');
      await load(true);
    } catch {
      setActionMsg('Free VRAM request failed.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="System Health and Control Center"
        className="w-full max-w-md h-full bg-surface-1 border-l border-border text-text-primary p-5 overflow-y-auto space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <Activity size={18} className="text-accent" />
            <h2 className="text-base font-semibold">Health &amp; Control Center</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void load(true)}
              aria-label="Refresh health"
              className="p-1.5 rounded-lg hover:bg-surface-2 text-text-muted"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close health center"
              className="p-1.5 rounded-lg hover:bg-surface-2 text-text-muted"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {!health && loading && (
          <p className="text-xs text-text-muted">Checking local subsystems…</p>
        )}

        {health && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-border bg-surface-2 p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Cpu size={14} className="text-accent" /> Brain &amp; Daemon
                </span>
                <span className="font-mono text-text-muted">PID {health.daemon.pid}</span>
              </div>
              <p className="text-text-muted">
                Mode: <strong className="text-text-primary">{health.brain.mode ?? 'unknown'}</strong>
                {health.brain.local_model ? ` · Local: ${health.brain.local_model}` : ''}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-surface-2 p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Database size={14} className="text-accent" /> DayPilot SQLite
                </span>
                <span className={health.daypilot.ok ? 'text-emerald-400' : 'text-red-400'}>
                  {health.daypilot.integrity ?? (health.daypilot.ok ? 'ok' : 'error')}
                </span>
              </div>
              <p className="text-text-muted">
                Tasks: {health.daypilot.tasks ?? 0} · Blocks: {health.daypilot.blocks ?? 0}
              </p>
              <p className="text-text-muted">
                Last backup: {health.daypilot.last_backup_utc ?? 'none yet'}
              </p>
            </div>

            <div className="rounded-xl border border-border bg-surface-2 p-3 space-y-1">
              <span className="font-semibold flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-accent" /> Knowledge &amp; Automation
              </span>
              <p className="text-text-muted">
                Local RAG: {health.rag.folders ?? 0} folders, {health.rag.files ?? 0} files,{' '}
                {health.rag.chunks ?? 0} chunks
              </p>
              <p className="text-text-muted">
                Routines: {health.routines.count} · Screen Memory:{' '}
                {health.screen_memory.enabled ? `On (${health.screen_memory.ttl_hours}h)` : 'Off'}
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={runBackup}
                className="flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 font-medium hover:bg-surface-3"
              >
                Backup Now
              </button>
              <button
                type="button"
                onClick={freeVram}
                className="flex-1 rounded-lg bg-accent px-3 py-2 font-semibold text-white hover:opacity-90"
              >
                Free VRAM
              </button>
            </div>

            {actionMsg && (
              <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                {actionMsg}
              </p>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
