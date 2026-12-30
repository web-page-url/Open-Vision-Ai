import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CopilotModelPill } from '../CopilotModelPill';
import { LocalModelSelector } from '../LocalModelSelector';
import { pullLocalModel, type PullProgressEvent } from '../../lib/localModelsApi';

describe('Plan 22 UI & Streaming Pull', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders CopilotModelPill cleanly without throwing', () => {
    const html = renderToStaticMarkup(<CopilotModelPill />);
    expect(html).toContain('Switch active AI model or routing mode');
    expect(html).toContain('Cloud');
  });

  it('renders LocalModelSelector card with Pull Model button', () => {
    const html = renderToStaticMarkup(<LocalModelSelector variant="card" />);
    expect(html).toContain('Pull Model');
    expect(html).toContain('Local Ollama LLM');
  });

  it('parses NDJSON streaming progress in pullLocalModel()', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      '{"status":"pulling manifest","percent":0,"done":false}\n',
      '{"status":"downloading","completed":50,"total":100,"percent":50,"done":false}\n{"status":"success","percent":100,"done":true}\n',
    ];
    let idx = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (idx < chunks.length) {
          controller.enqueue(encoder.encode(chunks[idx++]));
        } else {
          controller.close();
        }
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream, { status: 200 })),
    );

    const seen: PullProgressEvent[] = [];
    const final = await pullLocalModel('llama3.2:3b', (ev) => seen.push(ev));
    expect(seen.map((e) => e.percent)).toEqual([0, 50, 100]);
    expect(final.done).toBe(true);
    expect(final.status).toBe('success');
  });
});
