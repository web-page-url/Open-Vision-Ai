import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Cpu, Power, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchLocalModels,
  freeLocalVram,
  LOCAL_MODEL_CHANGED_EVENT,
  selectLocalModel,
  type LocalModelChangedDetail,
  type LocalModelsResponse,
} from '../lib/localModelsApi';

function shortModelLabel(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'Local';
  return trimmed.length > 16 ? `${trimmed.slice(0, 15)}…` : trimmed;
}

export function CopilotModelPill() {
  const [data, setData] = useState<LocalModelsResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchLocalModels();
      setData(next);
    } catch {
      // Keep quiet when offline
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onExternal = (ev: Event) => {
      const detail = (ev as CustomEvent<LocalModelChangedDetail>).detail;
      if (!detail) return;
      setData((prev) =>
        prev
          ? {
              ...prev,
              active_model: detail.active_model,
              local_only_default: detail.local_only_default,
            }
          : prev,
      );
    };
    window.addEventListener(LOCAL_MODEL_CHANGED_EVENT, onExternal);
    return () => window.removeEventListener(LOCAL_MODEL_CHANGED_EVENT, onExternal);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const localOnly = !!data?.local_only_default;
  const activeModel = data?.active_model || 'qwen3.5:2b';
  const running = !!data?.ollama_running;
  const models = data?.models ?? [];

  const handleRoute = async (nextLocalOnly: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await selectLocalModel({ local_only: nextLocalOnly });
      setData((prev) =>
        prev ? { ...prev, local_only_default: res.local_only_default } : prev,
      );
      toast.success(
        res.local_only_default
          ? `Copilot set to Local Only (${res.active_model})`
          : 'Copilot set to Cloud + Local Fallback',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to switch routing');
    } finally {
      setBusy(false);
    }
  };

  const handlePickModel = async (name: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await selectLocalModel({ model: name, unload_previous: true });
      setData((prev) =>
        prev ? { ...prev, active_model: res.active_model } : prev,
      );
      toast.success(`Switched local LLM to ${res.active_model}`);
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to switch local model');
    } finally {
      setBusy(false);
    }
  };

  const handleFreeVram = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await freeLocalVram();
      toast.success(res.message);
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to free VRAM');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh();
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Switch active AI model or routing mode"
        title={
          localOnly
            ? `Local Only: ${activeModel} (click to switch)`
            : `Cloud + Local Fallback (${activeModel}) — click to switch`
        }
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium max-w-[155px] cursor-pointer transition-colors"
        style={{
          background: 'var(--color-bg-tertiary)',
          color: 'var(--color-text-secondary)',
          border: '1px solid var(--color-border)',
        }}
      >
        <span
          className="shrink-0"
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: localOnly ? '#22c55e' : 'var(--color-accent)',
          }}
        />
        <span className="truncate">
          {localOnly ? shortModelLabel(activeModel) : 'Cloud'}
        </span>
        <ChevronDown size={11} className="shrink-0 opacity-75" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Copilot model switcher"
          className="absolute left-0 top-full mt-1.5 w-64 rounded-xl p-2.5 space-y-2 z-50 shadow-xl"
          style={{
            background: 'var(--color-bg-secondary)',
            border: '1px solid var(--color-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--color-text)' }}>
              <Cpu size={12} style={{ color: 'var(--color-accent)' }} />
              AI Route & Local LLM
            </span>
            <button
              type="button"
              onClick={() => void refresh()}
              className="p-1 rounded cursor-pointer"
              style={{ color: 'var(--color-text-tertiary)' }}
              aria-label="Refresh local models"
            >
              <RefreshCw size={11} />
            </button>
          </div>

          <div
            className="grid grid-cols-2 gap-1 p-0.5 rounded-lg"
            style={{ background: 'var(--color-bg)' }}
          >
            <button
              type="button"
              disabled={busy}
              aria-pressed={!localOnly}
              onClick={() => void handleRoute(false)}
              className="px-2 py-1 rounded text-[10px] font-medium cursor-pointer"
              style={{
                background: !localOnly ? 'var(--color-surface)' : 'transparent',
                color: !localOnly ? 'var(--color-text)' : 'var(--color-text-tertiary)',
              }}
            >
              Cloud + Fallback
            </button>
            <button
              type="button"
              disabled={busy}
              aria-pressed={localOnly}
              onClick={() => void handleRoute(true)}
              className="px-2 py-1 rounded text-[10px] font-medium cursor-pointer"
              style={{
                background: localOnly ? 'var(--color-surface)' : 'transparent',
                color: localOnly ? 'var(--color-text)' : 'var(--color-text-tertiary)',
              }}
            >
              Local Only
            </button>
          </div>

          {!running ? (
            <p className="text-[11px] px-1" style={{ color: 'var(--color-text-tertiary)' }}>
              Ollama offline · saved: <code>{activeModel}</code>
            </p>
          ) : models.length === 0 ? (
            <p className="text-[11px] px-1" style={{ color: 'var(--color-text-tertiary)' }}>
              No local chat models installed yet.
            </p>
          ) : (
            <div className="max-h-44 overflow-y-auto space-y-1">
              {models.map((m) => {
                const isActive = m.name.toLowerCase() === activeModel.toLowerCase();
                return (
                  <button
                    key={m.name}
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePickModel(m.name)}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] cursor-pointer"
                    style={{
                      background: isActive ? 'var(--color-surface)' : 'var(--color-bg)',
                      border: isActive
                        ? '1px solid var(--color-accent)'
                        : '1px solid var(--color-border)',
                      color: 'var(--color-text)',
                    }}
                  >
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="inline-flex items-center gap-1 shrink-0 text-[10px]" style={{ color: 'var(--color-text-tertiary)' }}>
                      {m.loaded && (
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: '#22c55e',
                          }}
                          title="Loaded in GPU VRAM"
                        />
                      )}
                      {m.parameter_size || ''}
                      {isActive && <Check size={11} style={{ color: 'var(--color-accent)' }} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {running && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFreeVram()}
              className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium cursor-pointer"
              style={{
                background: 'var(--color-bg-tertiary)',
                color: 'var(--color-text-secondary)',
                border: '1px solid var(--color-border)',
              }}
            >
              <Power size={11} />
              Free Local VRAM
            </button>
          )}
        </div>
      )}
    </div>
  );
}
