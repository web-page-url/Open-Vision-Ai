import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocalModelSelector } from '../LocalModelSelector';
import {
  fetchLocalModels,
  freeLocalVram,
  LOCAL_MODEL_CHANGED_EVENT,
  selectLocalModel,
} from '../../lib/localModelsApi';

describe('LocalModelSelector & localModelsApi', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders card variant with Ollama status, routing toggle, and VRAM controls', () => {
    const html = renderToStaticMarkup(<LocalModelSelector variant="card" />);
    expect(html).toContain('Local Ollama LLM');
    expect(html).toContain('Cloud + Local Fallback');
    expect(html).toContain('Local Only');
    expect(html).toContain('Unload previous model from VRAM on switch');
    expect(html).toContain('Free VRAM');
  });

  it('renders compact variant dropdown with refresh button', () => {
    const html = renderToStaticMarkup(<LocalModelSelector variant="compact" />);
    expect(html).toContain('aria-label="Local Ollama model"');
    expect(html).toContain('aria-label="Refresh local models"');
  });

  it('fetches local models, switches active model, and broadcasts change event', async () => {
    const dispatched: Array<{ active_model: string; local_only_default: boolean }> = [];
    const fakeWindow = {
      dispatchEvent: (ev: CustomEvent) => {
        dispatched.push(ev.detail);
        return true;
      },
    };
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal(
      'CustomEvent',
      class MockCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/v1/ultron/local-models')) {
          return new Response(
            JSON.stringify({
              ollama_running: true,
              ollama_url: 'http://localhost:11434',
              active_model: 'qwen3.5:2b',
              local_only_default: false,
              vision_model: 'qwen3.5:2b',
              models: [
                {
                  name: 'qwen3.5:2b',
                  parameter_size: '2B',
                  quantization: 'Q4_K_M',
                  family: 'qwen3',
                  size_gb: 1.8,
                  loaded: true,
                  vram_mb: 2048,
                },
                {
                  name: 'llama3.2:3b',
                  parameter_size: '3.2B',
                  quantization: 'Q4_K_M',
                  family: 'llama',
                  size_gb: 2.0,
                  loaded: false,
                  vram_mb: 0,
                },
              ],
              embedding_models: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/v1/ultron/local-model') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              ok: true,
              active_model: body.model ?? 'qwen3.5:2b',
              previous_model: 'qwen3.5:2b',
              unloaded_previous: !!body.unload_previous,
              local_only_default: !!body.local_only,
              persisted: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/v1/ultron/local/stop') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ ok: true, stopped: 1, message: 'Stopped 1 local LLM process and freed VRAM.' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const list = await fetchLocalModels();
    expect(list.ollama_running).toBe(true);
    expect(list.models.map((m) => m.name)).toEqual(['qwen3.5:2b', 'llama3.2:3b']);

    const switched = await selectLocalModel({
      model: 'llama3.2:3b',
      unload_previous: true,
      local_only: true,
    });
    expect(switched.active_model).toBe('llama3.2:3b');
    expect(switched.unloaded_previous).toBe(true);
    expect(switched.local_only_default).toBe(true);
    expect(LOCAL_MODEL_CHANGED_EVENT).toBe('ultron:local-model-changed');
    expect(dispatched).toEqual([{ active_model: 'llama3.2:3b', local_only_default: true }]);

    const stopped = await freeLocalVram();
    expect(stopped.ok).toBe(true);
    expect(stopped.stopped).toBe(1);
  });
});
