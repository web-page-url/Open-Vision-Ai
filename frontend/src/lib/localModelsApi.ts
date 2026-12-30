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

export interface LocalModelsResponse {
  ollama_running: boolean;
  ollama_url: string;
  active_model: string;
  local_only_default: boolean;
  vision_model: string;
  models: LocalModelInfo[];
  embedding_models: string[];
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
