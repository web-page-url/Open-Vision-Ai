import { apiFetch } from './api';

export interface LocalModelInfo {
  name: string;
  parameter_size: string;
  quantization: string;
  family: string;
  size_gb: number;
  loaded: boolean;
  vram_mb: number;
}

export interface RecommendedLocalModel {
  name: string;
  parameter_size: string;
  est_vram_gb: number;
  tagline: string;
  installed: boolean;
  fit: 'fits' | 'tight' | 'too_large' | 'unknown';
}

export interface PullProgressEvent {
  status: string;
  completed?: number;
  total?: number;
  percent?: number | null;
  done?: boolean;
  error?: string;
}

export interface LocalModelsResponse {
  ollama_running: boolean;
  ollama_url: string;
  active_model: string;
  local_only_default: boolean;
  vision_model: string;
  models: LocalModelInfo[];
  embedding_models: string[];
  gpu_vram_total_gb?: number | null;
  gpu_vram_free_gb?: number | null;
  recommended_models?: RecommendedLocalModel[];
}

export interface SelectLocalModelResponse {
  ok: boolean;
  active_model: string;
  previous_model: string;
  unloaded_previous: boolean;
  local_only_default: boolean;
  persisted: boolean;
}

export const LOCAL_MODEL_CHANGED_EVENT = 'ultron:local-model-changed';

export interface LocalModelChangedDetail {
  active_model: string;
  local_only_default: boolean;
}

export function broadcastLocalModelChanged(detail: LocalModelChangedDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<LocalModelChangedDetail>(LOCAL_MODEL_CHANGED_EVENT, { detail }));
}

export async function fetchLocalModels(): Promise<LocalModelsResponse> {
  const res = await apiFetch('/v1/ultron/local-models');
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || `Failed to load local models (${res.status})`);
  }
  return res.json();
}

export async function selectLocalModel(payload: {
  model?: string;
  unload_previous?: boolean;
  local_only?: boolean;
}): Promise<SelectLocalModelResponse> {
  const res = await apiFetch('/v1/ultron/local-model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || `Failed to switch local model (${res.status})`);
  }
  const data: SelectLocalModelResponse = await res.json();
  broadcastLocalModelChanged({
    active_model: data.active_model,
    local_only_default: data.local_only_default,
  });
  return data;
}

export async function freeLocalVram(): Promise<{ ok: boolean; stopped: number; message: string }> {
  const res = await apiFetch('/v1/ultron/local/stop', { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || `Failed to free local VRAM (${res.status})`);
  }
  return res.json();
}

export async function pullLocalModel(
  model: string,
  onProgress?: (ev: PullProgressEvent) => void,
  signal?: AbortSignal,
): Promise<PullProgressEvent> {
  const res = await apiFetch('/v1/ultron/local-model/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.trim() }),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || `Failed to pull model (${res.status})`);
  }
  if (!res.body) {
    const doneEv: PullProgressEvent = { status: 'success', percent: 100, done: true };
    onProgress?.(doneEv);
    return doneEv;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let lastEvent: PullProgressEvent = { status: 'starting', percent: 0, done: false };

  const consumeLine = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      const ev = JSON.parse(trimmed) as PullProgressEvent;
      lastEvent = ev;
      onProgress?.(ev);
    } catch {
      // ignore partial/malformed lines
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx: number;
    while ((nlIdx = buffer.indexOf('\n')) !== -1) {
      consumeLine(buffer.slice(0, nlIdx));
      buffer = buffer.slice(nlIdx + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);

  if (lastEvent.error) {
    throw new Error(lastEvent.error);
  }
  return lastEvent;
}
