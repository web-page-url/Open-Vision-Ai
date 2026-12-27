import { create } from 'zustand';

export type CopilotActionStatus = 'pending' | 'applying' | 'applied' | 'dismissed';

export interface CopilotActionCard {
  id: string;
  action_id: string;
  action_type: string;
  title: string;
  summary: string;
  payload?: Record<string, unknown>;
  status: CopilotActionStatus;
  undone?: boolean;
}

export interface CopilotToolBadge {
  name: string;
  label: string;
  done?: boolean;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  personaName?: string;
  spoken?: boolean;
  tools?: CopilotToolBadge[];
  actions?: CopilotActionCard[];
  error?: string;
}

const MESSAGES_KEY = 'openultron-copilot-messages-v1';
const PREFS_KEY = 'openultron-copilot-prefs-v1';
const MAX_MESSAGES = 60;

interface StoredPrefs {
  pinned: boolean;
  voiceReplyEnabled: boolean;
}

function loadPrefs(): StoredPrefs {
  try {
    if (typeof localStorage === 'undefined') {
      return { pinned: false, voiceReplyEnabled: false };
    }
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { pinned: false, voiceReplyEnabled: false };
    const parsed = JSON.parse(raw);
    return {
      pinned: Boolean(parsed?.pinned),
      voiceReplyEnabled: Boolean(parsed?.voiceReplyEnabled),
    };
  } catch {
    return { pinned: false, voiceReplyEnabled: false };
  }
}

function savePrefs(prefs: StoredPrefs): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function loadMessages(): CopilotMessage[] {
  try {
    if (typeof sessionStorage === 'undefined') return [];
    const raw = sessionStorage.getItem(MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-MAX_MESSAGES) : [];
  } catch {
    return [];
  }
}

function saveMessages(messages: CopilotMessage[]): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(MESSAGES_KEY, JSON.stringify(messages.slice(-MAX_MESSAGES)));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function makeCopilotId(): string {
  return `cp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

interface CopilotState {
  open: boolean;
  pinned: boolean;
  voiceReplyEnabled: boolean;
  liveVoiceEnabled: boolean;
  liveVoicePaused: boolean;
  lastStatusText: string;
  activePersona: string;
  streaming: boolean;
  listening: boolean;
  speaking: boolean;
  messages: CopilotMessage[];

  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setPinned: (pinned: boolean) => void;
  togglePinned: () => void;
  setVoiceReplyEnabled: (enabled: boolean) => void;
  toggleVoiceReply: () => void;
  setLiveVoiceEnabled: (enabled: boolean) => void;
  toggleLiveVoice: () => void;
  setLiveVoicePaused: (paused: boolean) => void;
  setLastStatusText: (text: string) => void;
  setActivePersona: (name: string) => void;
  setStreaming: (streaming: boolean) => void;
  setListening: (listening: boolean) => void;
  setSpeaking: (speaking: boolean) => void;

  addMessage: (msg: CopilotMessage) => void;
  appendAssistantText: (id: string, delta: string) => void;
  setAssistantPersona: (id: string, personaName: string) => void;
  addToolBadge: (id: string, badge: CopilotToolBadge) => void;
  markToolsDone: (id: string) => void;
  addActionCard: (id: string, card: CopilotActionCard) => void;
  setMessageError: (id: string, error: string) => void;
  updateActionStatus: (actionId: string, status: CopilotActionStatus, undone?: boolean) => void;
  markLatestPendingActionApplied: () => boolean;
  clearMessages: () => void;
}

const initialPrefs = loadPrefs();

export const useCopilotStore = create<CopilotState>((set, get) => ({
  open: false,
  pinned: initialPrefs.pinned,
  voiceReplyEnabled: initialPrefs.voiceReplyEnabled,
  liveVoiceEnabled: false,
  liveVoicePaused: false,
  lastStatusText: '',
  activePersona: 'Ultron',
  streaming: false,
  listening: false,
  speaking: false,
  messages: loadMessages(),

  setOpen: (open) => set({ open }),
  toggleOpen: () => set((s) => ({ open: !s.open })),

  setPinned: (pinned) => {
    savePrefs({ pinned, voiceReplyEnabled: get().voiceReplyEnabled });
    set({ pinned });
  },
  togglePinned: () => {
    const next = !get().pinned;
    savePrefs({ pinned: next, voiceReplyEnabled: get().voiceReplyEnabled });
    set({ pinned: next });
  },

  setVoiceReplyEnabled: (voiceReplyEnabled) => {
    savePrefs({ pinned: get().pinned, voiceReplyEnabled });
    set({ voiceReplyEnabled });
  },
  toggleVoiceReply: () => {
    const next = !get().voiceReplyEnabled;
    savePrefs({ pinned: get().pinned, voiceReplyEnabled: next });
    set({ voiceReplyEnabled: next });
  },

  setLiveVoiceEnabled: (liveVoiceEnabled) =>
    set({
      liveVoiceEnabled,
      liveVoicePaused: false,
      ...(liveVoiceEnabled ? {} : { lastStatusText: '' }),
    }),
  toggleLiveVoice: () => {
    const next = !get().liveVoiceEnabled;
    set({
      liveVoiceEnabled: next,
      liveVoicePaused: false,
      ...(next ? {} : { lastStatusText: '' }),
    });
  },
  setLiveVoicePaused: (liveVoicePaused) => set({ liveVoicePaused }),
  setLastStatusText: (lastStatusText) => set({ lastStatusText }),

  setActivePersona: (activePersona) => set({ activePersona }),
  setStreaming: (streaming) => set({ streaming }),
  setListening: (listening) => set({ listening }),
  setSpeaking: (speaking) => set({ speaking }),

  addMessage: (msg) =>
    set((s) => {
      const next = [...s.messages, msg].slice(-MAX_MESSAGES);
      saveMessages(next);
      return { messages: next };
    }),

  appendAssistantText: (id, delta) =>
    set((s) => {
      const next = s.messages.map((m) => (m.id === id ? { ...m, text: m.text + delta } : m));
      saveMessages(next);
      return { messages: next };
    }),

  setAssistantPersona: (id, personaName) =>
    set((s) => {
      const next = s.messages.map((m) => (m.id === id ? { ...m, personaName } : m));
      saveMessages(next);
      return { messages: next, activePersona: personaName };
    }),

  addToolBadge: (id, badge) =>
    set((s) => {
      const next = s.messages.map((m) => {
        if (m.id !== id) return m;
        const existing = m.tools ?? [];
        if (existing.some((t) => t.name === badge.name && !t.done)) return m;
        return { ...m, tools: [...existing, badge] };
      });
      saveMessages(next);
      return { messages: next };
    }),

  markToolsDone: (id) =>
    set((s) => {
      const next = s.messages.map((m) => {
        if (m.id !== id || !m.tools?.length) return m;
        return { ...m, tools: m.tools.map((t) => ({ ...t, done: true })) };
      });
      saveMessages(next);
      return { messages: next };
    }),

  addActionCard: (id, card) =>
    set((s) => {
      const next = s.messages.map((m) => {
        if (m.id !== id) return m;
        const existing = m.actions ?? [];
        if (existing.some((a) => a.action_id === card.action_id)) return m;
        return { ...m, actions: [...existing, card] };
      });
      saveMessages(next);
      return { messages: next };
    }),

  setMessageError: (id, error) =>
    set((s) => {
      const next = s.messages.map((m) => (m.id === id ? { ...m, error } : m));
      saveMessages(next);
      return { messages: next };
    }),

  updateActionStatus: (actionId, status, undone) =>
    set((s) => {
      const next = s.messages.map((m) => {
        if (!m.actions?.length) return m;
        let changed = false;
        const actions = m.actions.map((a) => {
          if (a.action_id !== actionId) return a;
          changed = true;
          return { ...a, status, ...(undone !== undefined ? { undone } : {}) };
        });
        return changed ? { ...m, actions } : m;
      });
      saveMessages(next);
      return { messages: next };
    }),

  markLatestPendingActionApplied: () => {
    const msgs = get().messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const actions = msgs[i].actions;
      if (!actions?.length) continue;
      for (let j = actions.length - 1; j >= 0; j--) {
        if (actions[j].status === 'pending') {
          get().updateActionStatus(actions[j].action_id, 'applied');
          return true;
        }
      }
    }
    return false;
  },

  clearMessages: () => {
    saveMessages([]);
    set({ messages: [] });
  },
}));
