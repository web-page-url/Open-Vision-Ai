import { authHeaders, getBase } from './api';
import type { CopilotActionCard } from './copilotStore';
import { makeCopilotId } from './copilotStore';

const EVENT_MARK = '\x1e';

export type CopilotStreamEvent =
  | { type: 'tool'; name: string; label: string }
  | { type: 'persona'; name: string; id?: string }
  | { type: 'daypilot_action'; card: CopilotActionCard }
  | { type: 'error'; message: string }
  | { type: 'speaker_end' }
  | { type: 'other'; raw: Record<string, unknown> };

const TOOL_LABELS: Record<string, string> = {
  daypilot_summary: 'Checking DayPilot',
  daypilot_schedule: 'Checking calendar',
  daypilot_prepare_best_day: 'Building best day',
  daypilot_add_item: 'Drafting DayPilot item',
  daypilot_remove_item: 'Preparing removal',
  daypilot_focus_control: 'Updating focus timer',
  daypilot_quick_reschedule: 'Rescheduling block',
  daypilot_complete_task: 'Updating task',
  daypilot_undo: 'Undoing last change',
  search_notes: 'Searching notes',
  run_routine: 'Running routine',
  web_search: 'Searching web',
};

export function formatToolLabel(name: string): string {
  if (TOOL_LABELS[name]) return TOOL_LABELS[name];
  return name
    .replace(/^daypilot_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Parse a single JSON control frame emitted after the \x1e marker. */
export function parseCopilotFrame(rawJson: string): CopilotStreamEvent | null {
  const trimmed = rawJson.trim();
  if (!trimmed) return null;
  try {
    const data = JSON.parse(trimmed) as Record<string, unknown>;
    const kind = String(data.type ?? data.event ?? '');

    if (kind === 'tool' || typeof data.tool === 'string') {
      const name = String(data.name ?? data.tool ?? 'tool');
      const label = typeof data.label === 'string' && data.label ? data.label : formatToolLabel(name);
      return { type: 'tool', name, label };
    }

    if (kind === 'persona' || typeof data.persona_name === 'string') {
      const name = String(data.name ?? data.persona_name ?? data.persona ?? 'Ultron');
      return {
        type: 'persona',
        name,
        id: typeof data.id === 'string' ? data.id : undefined,
      };
    }

    if (kind === 'daypilot_action' || (typeof data.action_id === 'string' && typeof data.action_type === 'string')) {
      const act =
        typeof data.action === 'object' && data.action !== null
          ? (data.action as Record<string, unknown>)
          : undefined;
      const inner =
        act && typeof act.action === 'object' && act.action !== null
          ? (act.action as Record<string, unknown>)
          : undefined;

      const actionId = String(
        data.action_id ?? act?.action_id ?? inner?.action_id ?? data.id ?? act?.id ?? '',
      ).trim();
      if (!actionId) return null;

      const rawType = String(
        data.action_type ?? act?.action_type ?? act?.kind ?? inner?.kind ?? data.kind ?? 'action',
      );
      const actionType = rawType === 'day_plan' ? 'propose_day_plan' : rawType;

      const rawPayload = data.payload ?? act?.payload ?? inner?.payload;
      const payload = (typeof rawPayload === 'object' && rawPayload !== null
        ? rawPayload
        : undefined) as Record<string, unknown> | undefined;

      const summary = String(
        data.summary ??
          act?.summary ??
          inner?.summary ??
          data.description ??
          act?.description ??
          '',
      ).trim();

      const title = String(
        data.title ??
          act?.title ??
          (typeof payload?.title === 'string' && payload.title ? payload.title : '') ??
          '',
      ).trim() || summary || actionType.replace(/_/g, ' ');

      return {
        type: 'daypilot_action',
        card: {
          id: makeCopilotId(),
          action_id: actionId,
          action_type: actionType,
          title,
          summary: summary || title,
          payload,
          status: 'pending',
        },
      };
    }

    if (kind === 'error' || typeof data.error === 'string') {
      return {
        type: 'error',
        message: String(data.message ?? data.error ?? 'Unknown error'),
      };
    }

    if (kind === 'speaker_end') {
      return { type: 'speaker_end' };
    }

    return { type: 'other', raw: data };
  } catch {
    return null;
  }
}

export interface StreamCopilotOptions {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  spoken: boolean;
  context?: { route: string; screen: string };
  signal?: AbortSignal;
  onText: (delta: string) => void;
  onEvent: (ev: CopilotStreamEvent) => void;
}

/** Stream from /v1/ultron/reply/stream and split plain text vs \x1e{json}\n control frames. */
export async function streamCopilotReply(opts: StreamCopilotOptions): Promise<string> {
  const res = await fetch(`${getBase()}/v1/ultron/reply/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify({
      conversation_id: 'copilot-drawer',
      messages: opts.messages,
      events: true,
      spoken: opts.spoken,
      context: opts.context,
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    let detail = `Server returned ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string' && body.detail) detail = body.detail;
    } catch {
      // keep status message
    }
    throw new Error(detail);
  }

  if (!res.body) {
    const fallback = await res.text();
    if (fallback) opts.onText(fallback);
    return fallback;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  const flush = (final: boolean) => {
    while (buffer.length > 0) {
      const markIdx = buffer.indexOf(EVENT_MARK);
      if (markIdx === -1) {
        fullText += buffer;
        opts.onText(buffer);
        buffer = '';
        return;
      }
      if (markIdx > 0) {
        const textPart = buffer.slice(0, markIdx);
        fullText += textPart;
        opts.onText(textPart);
        buffer = buffer.slice(markIdx);
      }
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx === -1) {
        if (!final) return; // Wait for the rest of the frame line
        const frame = parseCopilotFrame(buffer.slice(1));
        if (frame) opts.onEvent(frame);
        buffer = '';
        return;
      }
      const rawLine = buffer.slice(1, nlIdx);
      buffer = buffer.slice(nlIdx + 1);
      const frame = parseCopilotFrame(rawLine);
      if (frame) opts.onEvent(frame);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    flush(false);
  }
  buffer += decoder.decode();
  flush(true);
  return fullText;
}

/** Sync drawer microphone presence with desktop wake-word listener. */
export async function setCopilotPresence(listening: boolean): Promise<void> {
  try {
    await fetch(`${getBase()}/v1/ultron/presence`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify({ hud_listening: listening }),
    });
  } catch {
    // Best-effort presence sync
  }
}

export interface SpeechPlaybackHandle {
  stop: () => void;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;

/**
 * Speak assistant reply via persona TTS (/v1/ultron/speak), falling back
 * to browser speechSynthesis (auto-selecting hi-IN vs en-IN) when offline.
 */
export function speakCopilotText(
  text: string,
  callbacks: { onStart?: () => void; onEnd?: () => void } = {},
): SpeechPlaybackHandle {
  const clean = text.replace(/[*_`#]/g, '').trim().slice(0, 1400);
  if (!clean) {
    callbacks.onEnd?.();
    return { stop: () => {} };
  }

  let stopped = false;
  let audio: HTMLAudioElement | null = null;
  let objUrl: string | null = null;
  const controller = new AbortController();

  const cleanup = () => {
    if (audio) {
      audio.pause();
      audio.src = '';
      audio = null;
    }
    if (objUrl) {
      URL.revokeObjectURL(objUrl);
      objUrl = null;
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    controller.abort();
    cleanup();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    callbacks.onEnd?.();
  };

  const fallbackNative = () => {
    if (stopped) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      callbacks.onEnd?.();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = DEVANAGARI_RE.test(clean) ? 'hi-IN' : 'en-IN';
      utter.onstart = () => callbacks.onStart?.();
      utter.onend = () => callbacks.onEnd?.();
      utter.onerror = () => callbacks.onEnd?.();
      window.speechSynthesis.speak(utter);
    } catch {
      callbacks.onEnd?.();
    }
  };

  void (async () => {
    try {
      const res = await fetch(`${getBase()}/v1/ultron/speak`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ text: clean }),
        signal: controller.signal,
      });
      if (!res.ok || stopped) {
        if (!stopped) fallbackNative();
        return;
      }
      const blob = await res.blob();
      if (stopped) return;
      objUrl = URL.createObjectURL(blob);
      audio = new Audio(objUrl);
      audio.onplay = () => callbacks.onStart?.();
      audio.onended = () => {
        cleanup();
        callbacks.onEnd?.();
      };
      audio.onerror = () => {
        cleanup();
        fallbackNative();
      };
      await audio.play();
    } catch {
      if (!stopped) fallbackNative();
    }
  })();

  return { stop };
}
