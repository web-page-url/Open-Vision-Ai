import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Cpu, Download, Power, RefreshCw, X } from 'lucide-react';
import {
  fetchLocalModels,
  freeLocalVram,
  LOCAL_MODEL_CHANGED_EVENT,
  pullLocalModel,
  selectLocalModel,
  type LocalModelChangedDetail,
  type LocalModelsResponse,
  type PullProgressEvent,
  type RecommendedLocalModel,
} from '../lib/localModelsApi';

export interface LocalModelSelectorProps {
  variant?: 'card' | 'compact';
  onChanged?: (detail: LocalModelChangedDetail) => void;
  onStatusMessage?: (message: string, kind?: 'success' | 'error') => void;
}

function formatVram(vramMb: number): string {
  if (vramMb >= 1024) return `${(vramMb / 1024).toFixed(1)} GB`;
  return `${vramMb} MB`;
}

function fitBadgeStyle(fit: RecommendedLocalModel['fit']): { label: string; bg: string; color: string } {
  switch (fit) {
    case 'fits':
      return { label: 'Fits GPU', bg: 'rgba(34, 197, 94, 0.14)', color: '#4ade80' };
    case 'tight':
      return { label: 'Tight', bg: 'rgba(245, 158, 11, 0.14)', color: '#fbbf24' };
    case 'too_large':
      return { label: 'Too Large', bg: 'rgba(239, 68, 68, 0.14)', color: '#f87171' };
    default:
      return { label: 'CPU / Auto', bg: 'var(--color-bg-tertiary)', color: 'var(--color-text-tertiary)' };
  }
}

export function LocalModelSelector({
  variant = 'card',
  onChanged,
  onStatusMessage,
}: LocalModelSelectorProps) {
  const [data, setData] = useState<LocalModelsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [busyRoute, setBusyRoute] = useState(false);
  const [busyVram, setBusyVram] = useState(false);
  const [unloadPrevious, setUnloadPrevious] = useState(true);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [showPull, setShowPull] = useState(false);
  const [pullInput, setPullInput] = useState('');
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullProgress, setPullProgress] = useState<PullProgressEvent | null>(null);
  const pullAbortRef = useRef<AbortController | null>(null);

  const notify = useCallback(
    (text: string, kind: 'success' | 'error' = 'success') => {
      setFeedback({ text, kind });
      onStatusMessage?.(text, kind);
    },
    [onStatusMessage],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchLocalModels();
      setData(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not reach Ultron server';
      setFeedback({ text: msg, kind: 'error' });
    } finally {
      setLoading(false);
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

  const handleSelectModel = async (modelName: string) => {
    if (!modelName || busyModel) return;
    setBusyModel(modelName);
    try {
      const res = await selectLocalModel({ model: modelName, unload_previous: unloadPrevious });
      setData((prev) =>
        prev
          ? {
              ...prev,
              active_model: res.active_model,
              local_only_default: res.local_only_default,
            }
          : prev,
      );
      onChanged?.({ active_model: res.active_model, local_only_default: res.local_only_default });
      notify(
        res.unloaded_previous
          ? `Switched local LLM to ${res.active_model} (freed previous VRAM)`
          : `Switched local LLM to ${res.active_model}`,
        'success',
      );
      void refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to switch local model', 'error');
    } finally {
      setBusyModel(null);
    }
  };

  const handleToggleRoute = async (localOnly: boolean) => {
    if (busyRoute) return;
    setBusyRoute(true);
    try {
      const res = await selectLocalModel({ local_only: localOnly });
      setData((prev) =>
        prev ? { ...prev, local_only_default: res.local_only_default } : prev,
      );
      onChanged?.({ active_model: res.active_model, local_only_default: res.local_only_default });
      notify(
        res.local_only_default
          ? `Routing set to Local Only (${res.active_model})`
          : `Routing set to Cloud + Local Fallback (${res.active_model})`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update routing mode', 'error');
    } finally {
      setBusyRoute(false);
    }
  };

  const handleFreeVram = async () => {
    if (busyVram) return;
    setBusyVram(true);
    try {
      const res = await freeLocalVram();
      notify(res.message, 'success');
      void refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to free local VRAM', 'error');
    } finally {
      setBusyVram(false);
    }
  };

  const handlePullModel = async (targetName: string) => {
    const cleaned = targetName.trim();
    if (!cleaned || pullingModel) return;
    const ctrl = new AbortController();
    pullAbortRef.current = ctrl;
    setPullingModel(cleaned);
    setPullProgress({ status: 'connecting to Ollama...', percent: 0, done: false });
    try {
      await pullLocalModel(cleaned, (ev) => setPullProgress(ev), ctrl.signal);
      notify(`Pulled ${cleaned}. Click it above to activate.`, 'success');
      setPullInput('');
      await refresh();
    } catch (err) {
      if (ctrl.signal.aborted) {
        notify(`Cancelled download of ${cleaned}.`, 'error');
      } else {
        notify(err instanceof Error ? err.message : `Failed to pull ${cleaned}`, 'error');
      }
    } finally {
      pullAbortRef.current = null;
      setPullingModel(null);
      setPullProgress(null);
    }
  };

  const handleCancelPull = () => {
    pullAbortRef.current?.abort();
  };

  if (variant === 'compact') {
    const models = data?.models ?? [];
    const active = data?.active_model ?? '';
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Local Ollama model"
            value={active}
            disabled={loading || !data?.ollama_running || models.length === 0 || !!busyModel}
            onChange={(e) => void handleSelectModel(e.target.value)}
            className="flex-1 min-w-0"
          >
            {models.length === 0 ? (
              <option value={active}>
                {loading
                  ? 'Loading local models...'
                  : data?.ollama_running
                    ? `${active || 'No local chat models'} (install with ollama pull)`
                    : `${active || 'qwen3.5:2b'} (Ollama offline)`}
              </option>
            ) : (
              <>
                {!models.some((m) => m.name === active) && active && (
                  <option value={active}>{active} (saved)</option>
                )}
                {models.map((m) => {
                  const parts = [m.name];
                  if (m.parameter_size) parts.push(m.parameter_size);
                  if (m.size_gb > 0) parts.push(`${m.size_gb.toFixed(1)} GB`);
                  if (m.loaded) parts.push('In VRAM');
                  return (
                    <option key={m.name} value={m.name}>
                      {parts.join(' · ')}
                    </option>
                  );
                })}
              </>
            )}
          </select>
          <button
            type="button"
            className="jv-icon"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label="Refresh local models"
            title="Refresh local models"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        {feedback && (
          <p
            className="text-[11px]"
            style={{ color: feedback.kind === 'error' ? '#f87171' : 'var(--color-accent)' }}
          >
            {feedback.text}
          </p>
        )}
      </div>
    );
  }

  const running = !!data?.ollama_running;
  const models = data?.models ?? [];
  const active = data?.active_model ?? '';
  const localOnly = !!data?.local_only_default;
  const visionModel = data?.vision_model ?? '';
  const gpuTotalGb = data?.gpu_vram_total_gb ?? null;
  const recommended = data?.recommended_models ?? [];

  return (
    <div className="space-y-3">
      {/* Header row: status + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu size={15} style={{ color: 'var(--color-accent)' }} />
          <span className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
            Local Ollama LLM
          </span>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
            style={{
              background: running ? 'rgba(34, 197, 94, 0.14)' : 'rgba(245, 158, 11, 0.14)',
              color: running ? '#4ade80' : '#fbbf24',
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: running ? '#22c55e' : '#f59e0b',
                display: 'inline-block',
              }}
            />
            {loading ? 'Checking...' : running ? 'Ollama Running' : 'Ollama Offline'}
          </span>
          {gpuTotalGb !== null && gpuTotalGb > 0 && (
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-medium"
              style={{
                background: 'var(--color-bg-tertiary)',
                color: 'var(--color-text-secondary)',
              }}
            >
              GPU · {gpuTotalGb.toFixed(1)} GB VRAM
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowPull((v) => !v)}
            aria-expanded={showPull}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer"
            style={{
              background: showPull ? 'rgba(34, 211, 238, 0.14)' : 'var(--color-bg-tertiary)',
              color: showPull ? 'var(--color-accent)' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <Download size={12} />
            Pull Model
            {showPull ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer"
            style={{
              background: 'var(--color-bg-tertiary)',
              color: 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleFreeVram()}
            disabled={busyVram || !running}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-45"
            style={{
              background: 'var(--color-bg-tertiary)',
              color: 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
            title="Stop running Ollama processes to reclaim GPU VRAM"
          >
            <Power size={12} />
            {busyVram ? 'Freeing...' : 'Free VRAM'}
          </button>
        </div>
      </div>

      {/* Routing mode toggle */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg"
        style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
      >
        <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
          Routing Mode
        </div>
        <div
          className="inline-flex gap-1 p-0.5 rounded-md"
          style={{ background: 'var(--color-bg-secondary)' }}
        >
          <button
            type="button"
            aria-pressed={!localOnly}
            disabled={busyRoute}
            onClick={() => void handleToggleRoute(false)}
            className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors"
            style={{
              background: !localOnly ? 'var(--color-surface)' : 'transparent',
              color: !localOnly ? 'var(--color-text)' : 'var(--color-text-tertiary)',
              boxShadow: !localOnly ? 'inset 0 0 0 1px var(--color-border)' : 'none',
            }}
          >
            Cloud + Local Fallback
          </button>
          <button
            type="button"
            aria-pressed={localOnly}
            disabled={busyRoute}
            onClick={() => void handleToggleRoute(true)}
            className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors"
            style={{
              background: localOnly ? 'var(--color-surface)' : 'transparent',
              color: localOnly ? 'var(--color-text)' : 'var(--color-text-tertiary)',
              boxShadow: localOnly ? 'inset 0 0 0 1px var(--color-border)' : 'none',
            }}
          >
            Local Only
          </button>
        </div>
      </div>

      {/* Model list or offline hint */}
      {!running ? (
        <div
          className="px-3 py-2.5 rounded-lg text-xs space-y-1"
          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
        >
          <div style={{ color: 'var(--color-text)' }}>
            Saved local model: <code>{active || 'qwen3.5:2b'}</code>
          </div>
          <div style={{ color: 'var(--color-text-tertiary)' }}>
            Start Ollama to discover installed local models (e.g. 2B, 3B, 7B) and switch with 1 click.
          </div>
        </div>
      ) : models.length === 0 ? (
        <div
          className="px-3 py-2.5 rounded-lg text-xs"
          style={{
            background: 'var(--color-bg)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          No local chat models installed yet. Run <code>ollama pull qwen3.5:2b</code> or{' '}
          <code>ollama pull llama3.2:3b</code>, then click Refresh.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {models.map((m) => {
            const isActive = m.name.toLowerCase() === active.toLowerCase();
            const isSwitching = busyModel === m.name;
            return (
              <button
                key={m.name}
                type="button"
                aria-pressed={isActive}
                disabled={!!busyModel}
                onClick={() => void handleSelectModel(m.name)}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer disabled:opacity-60"
                style={{
                  background: isActive ? 'var(--color-surface)' : 'var(--color-bg)',
                  border: isActive
                    ? '1px solid var(--color-accent)'
                    : '1px solid var(--color-border)',
                }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="text-xs font-medium truncate"
                      style={{ color: 'var(--color-text)' }}
                      title={m.name}
                    >
                      {m.name}
                    </span>
                    {m.parameter_size && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                        style={{
                          background: 'var(--color-bg-tertiary)',
                          color: 'var(--color-text-secondary)',
                        }}
                      >
                        {m.parameter_size}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]" style={{ color: 'var(--color-text-tertiary)' }}>
                    {m.size_gb > 0 && <span>{m.size_gb.toFixed(1)} GB</span>}
                    {m.quantization && <span>· {m.quantization}</span>}
                    {m.loaded && (
                      <span
                        className="px-1.5 py-0.5 rounded font-medium"
                        style={{
                          background: 'rgba(34, 197, 94, 0.14)',
                          color: '#4ade80',
                        }}
                      >
                        In VRAM{m.vram_mb > 0 ? ` · ${formatVram(m.vram_mb)}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="shrink-0">
                  {isSwitching ? (
                    <RefreshCw size={14} className="animate-spin" style={{ color: 'var(--color-accent)' }} />
                  ) : isActive ? (
                    <span
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold"
                      style={{
                        background: 'rgba(34, 211, 238, 0.15)',
                        color: 'var(--color-accent)',
                      }}
                    >
                      <Check size={11} />
                      Active
                    </span>
                  ) : (
                    <span className="text-[10px]" style={{ color: 'var(--color-text-tertiary)' }}>
                      Select
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Collapsible One-Click Model Pull & VRAM Fit Advisor */}
      {showPull && (
        <div
          className="p-3 rounded-lg space-y-2.5"
          style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={pullInput}
              onChange={(e) => setPullInput(e.target.value)}
              placeholder="e.g. llama3.2:3b or qwen2.5:7b"
              disabled={!running || !!pullingModel}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-xs"
              style={{
                background: 'var(--color-bg-secondary)',
                color: 'var(--color-text)',
                border: '1px solid var(--color-border)',
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pullInput.trim()) {
                  void handlePullModel(pullInput);
                }
              }}
            />
            <button
              type="button"
              disabled={!running || !pullInput.trim() || !!pullingModel}
              onClick={() => void handlePullModel(pullInput)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
              style={{
                background: 'var(--color-accent)',
                color: '#09090b',
              }}
            >
              <Download size={12} />
              Pull
            </button>
          </div>

          {pullingModel && pullProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate" style={{ color: 'var(--color-text)' }}>
                  Pulling <code>{pullingModel}</code> — {pullProgress.status}
                  {typeof pullProgress.percent === 'number' ? ` (${pullProgress.percent}%)` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleCancelPull}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
                  style={{ background: 'rgba(239, 68, 68, 0.14)', color: '#f87171' }}
                >
                  <X size={10} /> Cancel
                </button>
              </div>
              <div
                className="w-full h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--color-bg-tertiary)' }}
              >
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${typeof pullProgress.percent === 'number' ? pullProgress.percent : 15}%`,
                    background: 'var(--color-accent)',
                  }}
                />
              </div>
            </div>
          )}

          {recommended.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {recommended.map((preset) => {
                const badge = fitBadgeStyle(preset.fit);
                return (
                  <div
                    key={preset.name}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md"
                    style={{
                      background: 'var(--color-bg-secondary)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium truncate" style={{ color: 'var(--color-text)' }}>
                          {preset.name}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[9px] font-semibold"
                          style={{ background: badge.bg, color: badge.color }}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <div className="text-[10px] truncate" style={{ color: 'var(--color-text-tertiary)' }}>
                        ~{preset.est_vram_gb.toFixed(1)} GB · {preset.tagline}
                      </div>
                    </div>
                    {preset.installed ? (
                      <span className="text-[10px] font-medium shrink-0" style={{ color: '#4ade80' }}>
                        Installed
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!running || !!pullingModel}
                        onClick={() => void handlePullModel(preset.name)}
                        className="px-2 py-0.5 rounded text-[10px] font-medium shrink-0 cursor-pointer disabled:opacity-45"
                        style={{
                          background: 'var(--color-bg-tertiary)',
                          color: 'var(--color-text)',
                          border: '1px solid var(--color-border)',
                        }}
                      >
                        Pull
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Footer options & vision note */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
          <input
            type="checkbox"
            checked={unloadPrevious}
            onChange={(e) => setUnloadPrevious(e.target.checked)}
          />
          Unload previous model from VRAM on switch
        </label>
        {visionModel && active && visionModel.toLowerCase() !== active.toLowerCase() && (
          <span style={{ color: 'var(--color-text-tertiary)' }}>
            Screen vision stays on <code>{visionModel}</code>
          </span>
        )}
      </div>

      {feedback && (
        <div
          className="text-xs px-2.5 py-1.5 rounded-md"
          style={{
            background:
              feedback.kind === 'error'
                ? 'rgba(239, 68, 68, 0.12)'
                : 'rgba(34, 211, 238, 0.1)',
            color: feedback.kind === 'error' ? '#f87171' : 'var(--color-accent)',
          }}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
