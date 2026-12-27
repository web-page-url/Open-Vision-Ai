import { create } from 'zustand';

export interface FocusedTaskContext {
  id: string;
  title: string;
  pillar: string;
  career_restricted?: boolean;
}

export interface ScreenContextState {
  selectedDate: string | null;
  activeTab: string | null;
  focusedTask: FocusedTaskContext | null;
  selectedAgent: string | null;
  recentErrors: string[];

  setDayPilotContext: (patch: {
    selectedDate?: string | null;
    activeTab?: string | null;
    focusedTask?: FocusedTaskContext | null;
  }) => void;
  setSelectedAgent: (name: string | null) => void;
  setRecentErrors: (errors: string[]) => void;
  clearPageContext: () => void;
}

export const useScreenContextStore = create<ScreenContextState>((set) => ({
  selectedDate: null,
  activeTab: null,
  focusedTask: null,
  selectedAgent: null,
  recentErrors: [],

  setDayPilotContext: (patch) =>
    set((s) => ({
      selectedDate: patch.selectedDate !== undefined ? patch.selectedDate : s.selectedDate,
      activeTab: patch.activeTab !== undefined ? patch.activeTab : s.activeTab,
      focusedTask: patch.focusedTask !== undefined ? patch.focusedTask : s.focusedTask,
    })),

  setSelectedAgent: (selectedAgent) => set({ selectedAgent }),

  setRecentErrors: (errors) => set({ recentErrors: errors.slice(0, 3) }),

  clearPageContext: () =>
    set({
      selectedDate: null,
      activeTab: null,
      focusedTask: null,
      selectedAgent: null,
      recentErrors: [],
    }),
}));

/** Build a privacy-safe, compact context object for /v1/ultron/reply/stream. */
export function buildScreenContextPayload(route: string, screen: string): Record<string, unknown> {
  const st = useScreenContextStore.getState();
  const payload: Record<string, unknown> = { route, screen };
  if (st.selectedDate) payload.selectedDate = st.selectedDate;
  if (st.activeTab) payload.activeTab = st.activeTab;
  if (st.focusedTask) {
    payload.focusedTask = {
      id: st.focusedTask.id,
      title: st.focusedTask.title,
      pillar: st.focusedTask.pillar,
      career_restricted: Boolean(st.focusedTask.career_restricted),
    };
  }
  if (st.selectedAgent) payload.selectedAgent = st.selectedAgent;
  if (st.recentErrors.length > 0) payload.recentErrors = st.recentErrors.slice(0, 3);
  return payload;
}
