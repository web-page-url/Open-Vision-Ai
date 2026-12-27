import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  AudioLines,
  Check,
  Loader2,
  Mic,
  MicOff,
  Pin,
  PinOff,
  Radio,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { transcribeAudio } from '../lib/api';
import { daypilotApi, type DayPilotNudge } from '../lib/daypilotApi';
import {
  makeCopilotId,
  useCopilotStore,
  type CopilotActionCard,
  type CopilotMessage,
} from '../lib/copilotStore';
import {
  setCopilotPresence,
  speakCopilotText,
  streamCopilotReply,
  type SpeechPlaybackHandle,
} from '../lib/copilotStream';
import { matchVoiceCommand } from '../lib/copilotVoiceNav';
import { buildScreenContextPayload } from '../lib/screenContextStore';
import { CopilotFloatingPill, type ActiveFocusSummary } from './CopilotFloatingPill';

interface QuickPrompt {
  label: string;
  prompt: string;
}

const ROUTE_LABELS: Array<{ prefix: string; label: string }> = [
  { prefix: '/daypilot', label: 'DayPilot' },
  { prefix: '/dashboard', label: 'Dashboard' },
  { prefix: '/data-sources', label: 'Data Sources' },
  { prefix: '/agents', label: 'Agents' },
  { prefix: '/logs', label: 'Logs' },
  { prefix: '/settings', label: 'Settings' },
  { prefix: '/get-started', label: 'Get Started' },
];

export function getScreenContext(pathname: string): { route: string; screen: string; chips: QuickPrompt[] } {
  const match = ROUTE_LABELS.find((r) => pathname.startsWith(r.prefix));
  const screen = match ? match.label : 'Chat';

  if (pathname.startsWith('/daypilot')) {
    return {
      route: pathname,
      screen,
      chips: [
        { label: "Today's to-do", prompt: "What is my today's to-do list?" },
        { label: 'My calendar', prompt: 'What is in my calendar today?' },
        { label: 'Prepare best day', prompt: 'Prepare my best day for today' },
        { label: '+ Add event', prompt: 'Add gym from 6 PM to 7 PM to my calendar today' },
      ],
    };
  }

  return {
    route: pathname,
    screen,
    chips: [
      { label: "Today's to-do", prompt: "What is my today's to-do list?" },
      { label: 'My calendar', prompt: 'What is in my calendar today?' },
      { label: 'Prepare best day', prompt: 'Prepare my best day for today' },
      { label: 'Search notes', prompt: 'Search my notes for recent project priorities' },
    ],
  };
}

const CONFIRM_RE = /^(yes|yeah|yep|yup|sure|ok|okay|confirm|apply|do it|go ahead|haan|ha)\b/i;

const MUTATING_TOOLS = new Set([
  'daypilot_focus_control',
  'daypilot_quick_reschedule',
  'daypilot_complete_task',
  'daypilot_undo',
  'daypilot_add_item',
  'daypilot_remove_item',
  'daypilot_prepare_best_day',
]);

function formatActionBadge(actionType: string): string {
  switch (actionType) {
    case 'propose_day_plan':
      return 'DAY PLAN';
    case 'create_block':
    case 'reschedule_block':
    case 'delete_block':
      return 'CALENDAR';
    case 'create_task':
    case 'complete_task':
    case 'delete_task':
      return 'TASK';
    case 'create_commitment':
      return 'COMMITMENT';
    case 'create_goal':
      return 'GOAL';
    case 'create_habit':
      return 'HABIT';
    case 'create_video':
      return 'YOUTUBE';
    case 'create_learning':
      return 'LEARNING';
    default:
      return actionType.replace(/_/g, ' ').toUpperCase();
  }
}

function dispatchDayPilotRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('daypilot:refresh'));
  }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface GlobalAiCopilotProps {
  /** Optional snapshot override for deterministic SSR rendering tests. */
  ssrSnapshot?: {
    open?: boolean;
    liveVoiceEnabled?: boolean;
    liveVoicePaused?: boolean;
    activePersona?: string;
    messages?: CopilotMessage[];
  };
}

export function GlobalAiCopilot({ ssrSnapshot }: GlobalAiCopilotProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();

  const storeOpen = useCopilotStore((s) => s.open);
  const pinned = useCopilotStore((s) => s.pinned);
  const voiceReplyEnabled = useCopilotStore((s) => s.voiceReplyEnabled);
  const storeLiveVoice = useCopilotStore((s) => s.liveVoiceEnabled);
  const storeLivePaused = useCopilotStore((s) => s.liveVoicePaused);
  const lastStatusText = useCopilotStore((s) => s.lastStatusText);
  const storePersona = useCopilotStore((s) => s.activePersona);
  const streaming = useCopilotStore((s) => s.streaming);
  const listening = useCopilotStore((s) => s.listening);
  const speaking = useCopilotStore((s) => s.speaking);
  const storeMessages = useCopilotStore((s) => s.messages);

  const open = ssrSnapshot?.open ?? storeOpen;
  const liveVoiceEnabled = ssrSnapshot?.liveVoiceEnabled ?? storeLiveVoice;
  const liveVoicePaused = ssrSnapshot?.liveVoicePaused ?? storeLivePaused;
  const activePersona = ssrSnapshot?.activePersona ?? storePersona;
  const messages = ssrSnapshot?.messages ?? storeMessages;

  const setOpen = useCopilotStore((s) => s.setOpen);
  const toggleOpen = useCopilotStore((s) => s.toggleOpen);
  const setPinned = useCopilotStore((s) => s.setPinned);
  const togglePinned = useCopilotStore((s) => s.togglePinned);
  const toggleVoiceReply = useCopilotStore((s) => s.toggleVoiceReply);
  const setLiveVoiceEnabled = useCopilotStore((s) => s.setLiveVoiceEnabled);
  const setLiveVoicePaused = useCopilotStore((s) => s.setLiveVoicePaused);
  const setLastStatusText = useCopilotStore((s) => s.setLastStatusText);
  const setStreaming = useCopilotStore((s) => s.setStreaming);
  const setListening = useCopilotStore((s) => s.setListening);
  const setSpeaking = useCopilotStore((s) => s.setSpeaking);
  const addMessage = useCopilotStore((s) => s.addMessage);
  const appendAssistantText = useCopilotStore((s) => s.appendAssistantText);
  const setAssistantPersona = useCopilotStore((s) => s.setAssistantPersona);
  const addToolBadge = useCopilotStore((s) => s.addToolBadge);
  const markToolsDone = useCopilotStore((s) => s.markToolsDone);
  const addActionCard = useCopilotStore((s) => s.addActionCard);
  const setMessageError = useCopilotStore((s) => s.setMessageError);
  const updateActionStatus = useCopilotStore((s) => s.updateActionStatus);
  const markLatestPendingActionApplied = useCopilotStore((s) => s.markLatestPendingActionApplied);
  const clearMessages = useCopilotStore((s) => s.clearMessages);

  const [input, setInput] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [activeFocus, setActiveFocus] = useState<ActiveFocusSummary | null>(null);
  const [nudges, setNudges] = useState<DayPilotNudge[]>([]);
  const [dismissedNudgeIds, setDismissedNudgeIds] = useState<string[]>([]);
  const [pillDismissed, setPillDismissed] = useState(false);

  // Re-show floating pill whenever Live Voice is re-enabled or drawer opens
  useEffect(() => {
    if (open || liveVoiceEnabled) {
      setPillDismissed(false);
    }
  }, [open, liveVoiceEnabled]);

  // Poll active DayPilot focus session & proactive schedule nudges
  useEffect(() => {
    let alive = true;
    const pollFocus = async () => {
      try {
        const res = await daypilotApi.getFocus();
        if (!alive) return;
        const s = res.focus;
        if (s && (s.status === 'running' || s.status === 'paused')) {
          setActiveFocus({
            id: s.id,
            label: s.label,
            status: s.status,
            remaining_sec: s.remaining_sec,
          });
        } else {
          setActiveFocus(null);
        }
      } catch {
        // ignore when offline
      }
    };
    const pollNudges = async () => {
      try {
        const res = await daypilotApi.getNudges();
        if (alive && !res.quiet_hours) {
          setNudges(res.nudges ?? []);
        } else if (alive) {
          setNudges([]);
        }
      } catch {
        // ignore
      }
    };
    void pollFocus();
    void pollNudges();
    const fId = window.setInterval(() => void pollFocus(), 20000);
    const nId = window.setInterval(() => void pollNudges(), 60000);
    const onRefresh = () => {
      void pollFocus();
      void pollNudges();
    };
    window.addEventListener('daypilot:refresh', onRefresh);
    return () => {
      alive = false;
      window.clearInterval(fId);
      window.clearInterval(nId);
      window.removeEventListener('daypilot:refresh', onRefresh);
    };
  }, []);

  // Local 1-second focus countdown ticker when running
  useEffect(() => {
    if (!activeFocus || activeFocus.status !== 'running') return;
    const id = window.setInterval(() => {
      setActiveFocus((cur) =>
        cur && cur.status === 'running'
          ? { ...cur, remaining_sec: Math.max(0, cur.remaining_sec - 1) }
          : cur,
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeFocus?.id, activeFocus?.status]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerValue = listening && interimTranscript ? interimTranscript : input;

  // Auto-scale the side copilot composer height smoothly up to 220px as text grows
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxHeight = 220;
    const nextHeight = Math.min(Math.max(el.scrollHeight, 36), maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [composerValue, open]);
  const streamAbortRef = useRef<AbortController | null>(null);
  const speechHandleRef = useRef<SpeechPlaybackHandle | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const restartTimerRef = useRef<number | null>(null);
  const statusClearTimerRef = useRef<number | null>(null);
  const silentEndsRef = useRef<number>(0);
  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  const screenCtx = getScreenContext(location.pathname);

  const flashStatus = useCallback(
    (text: string) => {
      setLastStatusText(text);
      if (statusClearTimerRef.current !== null) {
        window.clearTimeout(statusClearTimerRef.current);
      }
      if (text) {
        statusClearTimerRef.current = window.setTimeout(() => {
          setLastStatusText('');
          statusClearTimerRef.current = null;
        }, 6000);
      }
    },
    [setLastStatusText],
  );

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const scheduleLiveRestart = useCallback(
    (delayMs: number) => {
      clearRestartTimer();
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        const st = useCopilotStore.getState();
        if (
          st.liveVoiceEnabled &&
          !st.liveVoicePaused &&
          !st.streaming &&
          !st.speaking &&
          !st.listening &&
          (typeof document === 'undefined' || !document.hidden)
        ) {
          void startListeningRef.current();
        }
      }, delayMs);
    },
    [clearRestartTimer],
  );

  // Auto-scroll message feed when messages change
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, open]);

  // Focus text input when drawer opens
  useEffect(() => {
    if (open) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 140);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  // Escape closes drawer when open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const stopSpeaking = useCallback(() => {
    speechHandleRef.current?.stop();
    speechHandleRef.current = null;
    setSpeaking(false);
  }, [setSpeaking]);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    setListening(false);
    setInterimTranscript('');
    void setCopilotPresence(false);
  }, [setListening]);

  // Clean up mic / audio / streams on unmount
  useEffect(() => {
    return () => {
      clearRestartTimer();
      if (statusClearTimerRef.current !== null) {
        window.clearTimeout(statusClearTimerRef.current);
      }
      streamAbortRef.current?.abort();
      speechHandleRef.current?.stop();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      void setCopilotPresence(false);
    };
  }, [clearRestartTimer]);

  // Pause Live Voice cleanly when browser tab is hidden, resume on return
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => {
      const st = useCopilotStore.getState();
      if (!st.liveVoiceEnabled) return;
      if (document.hidden) {
        clearRestartTimer();
        stopListening();
      } else if (!st.liveVoicePaused && !st.streaming && !st.speaking) {
        scheduleLiveRestart(400);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [clearRestartTimer, scheduleLiveRestart, stopListening]);

  // React to liveVoiceEnabled / liveVoicePaused store toggles (including Alt+L)
  useEffect(() => {
    if (!storeLiveVoice) {
      clearRestartTimer();
      stopListening();
      return;
    }
    if (storeLivePaused) {
      clearRestartTimer();
      stopListening();
      return;
    }
    if (!getSpeechRecognitionCtor()) {
      toast.error('Continuous Live Voice requires browser SpeechRecognition. Use the mic button for push-to-talk.');
      setLiveVoiceEnabled(false);
      return;
    }
    if (!useCopilotStore.getState().listening && !useCopilotStore.getState().streaming && !useCopilotStore.getState().speaking) {
      scheduleLiveRestart(120);
    }
  }, [storeLiveVoice, storeLivePaused, clearRestartTimer, scheduleLiveRestart, setLiveVoiceEnabled, stopListening]);

  const sendPrompt = useCallback(
    async (rawText: string, opts: { spoken?: boolean } = {}) => {
      const text = rawText.trim();
      if (!text || useCopilotStore.getState().streaming) return;

      stopSpeaking();
      setInput('');
      setInterimTranscript('');

      const spoken = Boolean(opts.spoken);
      const liveNow = useCopilotStore.getState().liveVoiceEnabled;

      // Handle instant cross-page voice navigation & copilot controls locally
      const voiceCmd = matchVoiceCommand(text);
      if (voiceCmd) {
        if (voiceCmd.type === 'live_voice') {
          if (voiceCmd.action === 'stop') {
            setLiveVoiceEnabled(false);
            stopListening();
            toast.info('Live Voice stopped');
          } else {
            setLiveVoicePaused(true);
            stopListening();
            flashStatus('Live Voice paused');
          }
          return;
        }
        if (voiceCmd.type === 'drawer') {
          if (voiceCmd.action === 'open') setOpen(true);
          else if (voiceCmd.action === 'close') setOpen(false);
          else if (voiceCmd.action === 'pin') setPinned(true);
          else if (voiceCmd.action === 'unpin') setPinned(false);
          flashStatus(`Copilot ${voiceCmd.action}ed`);
          if (liveNow && !useCopilotStore.getState().liveVoicePaused) {
            scheduleLiveRestart(350);
          }
          return;
        }
        if (voiceCmd.type === 'navigate') {
          if (voiceCmd.path === '/ultron') {
            clearRestartTimer();
            setLiveVoiceEnabled(false);
            stopListening();
            setOpen(false);
            navigate('/ultron');
            return;
          }
          navigate(voiceCmd.path);
          flashStatus(`Opened ${voiceCmd.label}`);
          if (spoken || liveNow || useCopilotStore.getState().voiceReplyEnabled) {
            speechHandleRef.current = speakCopilotText(`Opening ${voiceCmd.label}.`, {
              onStart: () => setSpeaking(true),
              onEnd: () => {
                setSpeaking(false);
                if (useCopilotStore.getState().liveVoiceEnabled && !useCopilotStore.getState().liveVoicePaused) {
                  scheduleLiveRestart(450);
                }
              },
            });
          } else if (liveNow && !useCopilotStore.getState().liveVoicePaused) {
            scheduleLiveRestart(350);
          }
          return;
        }
      }

      const userMsg: CopilotMessage = {
        id: makeCopilotId(),
        role: 'user',
        text,
        timestamp: Date.now(),
        spoken,
      };
      addMessage(userMsg);

      const historyPayload = useCopilotStore
        .getState()
        .messages.slice(-16)
        .map((m) => ({ role: m.role, content: m.text }));

      const assistantId = makeCopilotId();
      addMessage({
        id: assistantId,
        role: 'assistant',
        text: '',
        timestamp: Date.now(),
        personaName: useCopilotStore.getState().activePersona,
        spoken,
      });

      const controller = new AbortController();
      streamAbortRef.current = controller;
      setStreaming(true);

      let sawMutatingTool = false;
      const isConfirmation = CONFIRM_RE.test(text);

      try {
        const finalText = await streamCopilotReply({
          messages: historyPayload,
          spoken,
          context: buildScreenContextPayload(screenCtx.route, screenCtx.screen) as {
            route: string;
            screen: string;
          },
          signal: controller.signal,
          onText: (delta) => {
            appendAssistantText(assistantId, delta);
          },
          onEvent: (ev) => {
            if (ev.type === 'tool') {
              addToolBadge(assistantId, { name: ev.name, label: ev.label, done: false });
              if (MUTATING_TOOLS.has(ev.name)) {
                sawMutatingTool = true;
              }
            } else if (ev.type === 'persona') {
              setAssistantPersona(assistantId, ev.name);
            } else if (ev.type === 'daypilot_action') {
              addActionCard(assistantId, ev.card);
            } else if (ev.type === 'error') {
              setMessageError(assistantId, ev.message);
            }
          },
        });

        markToolsDone(assistantId);

        if (isConfirmation) {
          const flipped = markLatestPendingActionApplied();
          if (flipped) {
            dispatchDayPilotRefresh();
          }
        }
        if (sawMutatingTool) {
          dispatchDayPilotRefresh();
        }

        const shouldSpeak =
          spoken ||
          useCopilotStore.getState().liveVoiceEnabled ||
          useCopilotStore.getState().voiceReplyEnabled;
        if (finalText.trim()) {
          flashStatus(finalText.trim().split('\n')[0].slice(0, 110));
        }
        if (shouldSpeak && finalText.trim()) {
          speechHandleRef.current = speakCopilotText(finalText, {
            onStart: () => setSpeaking(true),
            onEnd: () => {
              setSpeaking(false);
              if (useCopilotStore.getState().liveVoiceEnabled && !useCopilotStore.getState().liveVoicePaused) {
                scheduleLiveRestart(450);
              }
            },
          });
        } else if (useCopilotStore.getState().liveVoiceEnabled && !useCopilotStore.getState().liveVoicePaused) {
          scheduleLiveRestart(400);
        }
      } catch (err) {
        markToolsDone(assistantId);
        if ((err as { name?: string })?.name !== 'AbortError') {
          const msg = err instanceof Error ? err.message : 'Unable to reach AI backend';
          setMessageError(assistantId, msg);
          if (useCopilotStore.getState().liveVoiceEnabled && !useCopilotStore.getState().liveVoicePaused) {
            scheduleLiveRestart(900);
          }
        }
      } finally {
        streamAbortRef.current = null;
        setStreaming(false);
      }
    },
    [
      addActionCard,
      addMessage,
      addToolBadge,
      appendAssistantText,
      clearRestartTimer,
      flashStatus,
      markLatestPendingActionApplied,
      markToolsDone,
      navigate,
      scheduleLiveRestart,
      screenCtx.route,
      screenCtx.screen,
      setAssistantPersona,
      setLiveVoiceEnabled,
      setLiveVoicePaused,
      setMessageError,
      setOpen,
      setPinned,
      setSpeaking,
      setStreaming,
      stopListening,
      stopSpeaking,
    ],
  );

  const startListening = useCallback(async () => {
    stopSpeaking();
    const Ctor = getSpeechRecognitionCtor();

    if (Ctor) {
      try {
        const rec = new Ctor();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = navigator.language || 'en-IN';
        let finalBuffer = '';

        rec.onresult = (ev) => {
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const chunk = ev.results[i][0]?.transcript ?? '';
            if (ev.results[i].isFinal) {
              finalBuffer += chunk;
            } else {
              interim += chunk;
            }
          }
          setInterimTranscript((finalBuffer + ' ' + interim).trim());
        };

        rec.onerror = (ev) => {
          const code = ev?.error ?? '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            toast.error('Microphone permission denied. You can still type below.');
            setLiveVoiceEnabled(false);
          }
          setListening(false);
          setInterimTranscript('');
          void setCopilotPresence(false);
        };

        rec.onend = () => {
          recognitionRef.current = null;
          setListening(false);
          void setCopilotPresence(false);
          const spokenText = finalBuffer.trim();
          setInterimTranscript('');
          if (spokenText) {
            silentEndsRef.current = 0;
            void sendPrompt(spokenText, { spoken: true });
          } else {
            const st = useCopilotStore.getState();
            if (st.liveVoiceEnabled && !st.liveVoicePaused && !st.streaming && !st.speaking) {
              silentEndsRef.current += 1;
              const backoff = silentEndsRef.current >= 2 ? 1200 : 350;
              scheduleLiveRestart(backoff);
            }
          }
        };

        recognitionRef.current = rec;
        setListening(true);
        void setCopilotPresence(true);
        rec.start();
        return;
      } catch {
        // Fall through to MediaRecorder fallback
      }
    }

    // Fallback: record audio and transcribe via /v1/speech/transcribe
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Voice input is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recorderChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recorderChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        void setCopilotPresence(false);
        const blob = new Blob(recorderChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        try {
          const result = await transcribeAudio(blob);
          if (result.text?.trim()) {
            void sendPrompt(result.text.trim(), { spoken: true });
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Transcription failed');
        }
      };
      recorderRef.current = recorder;
      setListening(true);
      void setCopilotPresence(true);
      recorder.start();
    } catch {
      toast.error('Microphone permission denied. You can still type below.');
      setListening(false);
      void setCopilotPresence(false);
    }
  }, [scheduleLiveRestart, sendPrompt, setListening, setLiveVoiceEnabled, stopSpeaking]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  const toggleMic = useCallback(() => {
    if (listening) {
      stopListening();
    } else {
      void startListening();
    }
  }, [listening, startListening, stopListening]);

  const handleApplyAction = useCallback(
    async (card: CopilotActionCard) => {
      updateActionStatus(card.action_id, 'applying');
      try {
        if (card.action_type === 'propose_day_plan') {
          await daypilotApi.applyDayPlan({ action_id: card.action_id });
        } else {
          await daypilotApi.applyAction(card.action_id);
        }
        updateActionStatus(card.action_id, 'applied', false);
        dispatchDayPilotRefresh();
        toast.success(`Applied: ${card.title}`);
      } catch (err) {
        updateActionStatus(card.action_id, 'pending');
        toast.error(err instanceof Error ? err.message : 'Could not apply action');
      }
    },
    [updateActionStatus],
  );

  const handleDismissAction = useCallback(
    async (card: CopilotActionCard) => {
      updateActionStatus(card.action_id, 'dismissed');
      try {
        await daypilotApi.dismissAction(card.action_id);
      } catch {
        // Keep dismissed locally even if already dismissed on server
      }
    },
    [updateActionStatus],
  );

  const handleUndoAction = useCallback(
    async (card: CopilotActionCard) => {
      try {
        const res = await daypilotApi.undoLastAction();
        if (res.undone) {
          updateActionStatus(card.action_id, 'applied', true);
          dispatchDayPilotRefresh();
          toast.success(res.summary || 'Last DayPilot change undone');
        } else {
          toast.info(res.summary || 'Nothing to undo');
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Undo failed');
      }
    },
    [updateActionStatus],
  );

  const handleStopStream = useCallback(() => {
    streamAbortRef.current?.abort();
    setStreaming(false);
  }, [setStreaming]);

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendPrompt(input, { spoken: false });
    } else if (e.altKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMic();
    }
  };

  const drawerClass = pinned
    ? 'fixed top-0 right-0 h-full w-full sm:w-[400px] xl:static xl:w-[400px] xl:shrink-0 z-50 xl:z-20 flex flex-col transition-transform duration-200 ease-out'
    : 'fixed top-0 right-0 h-full w-full sm:w-[400px] md:w-[420px] z-50 flex flex-col shadow-2xl transition-transform duration-200 ease-out';

  let latestPendingAction: CopilotActionCard | null = null;
  for (let i = messages.length - 1; i >= 0 && !latestPendingAction; i--) {
    const acts = messages[i].actions;
    if (!acts?.length) continue;
    for (let j = acts.length - 1; j >= 0; j--) {
      if (acts[j].status === 'pending') {
        latestPendingAction = acts[j];
        break;
      }
    }
  }

  return (
    <>
      {/* Persistent Right-Edge AI Toggle Tab (visible on every screen when drawer is closed) */}
      {!open && (
        <button
          type="button"
          onClick={toggleOpen}
          aria-label="Open AI Copilot (Ctrl+.)"
          aria-expanded={false}
          title="AI Copilot — Talk or Type (Ctrl+.)"
          className="fixed right-0 bottom-28 z-40 flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-l-2xl cursor-pointer transition-all duration-150 hover:pr-3 group"
          style={{
            background: 'var(--color-bg-secondary)',
            borderTop: '1px solid var(--color-border)',
            borderBottom: '1px solid var(--color-border)',
            borderLeft: '2px solid var(--color-accent)',
            color: 'var(--color-text)',
            boxShadow: '-6px 0 24px color-mix(in srgb, var(--color-accent) 22%, transparent)',
          }}
        >
          <span
            className="w-7 h-7 rounded-lg flex items-center justify-center transition-transform group-hover:scale-105"
            style={{
              background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)',
              color: 'var(--color-accent)',
            }}
          >
            <Sparkles size={15} />
          </span>
          <span
            className="text-[10px] font-bold tracking-widest uppercase select-none"
            style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
          >
            AI
          </span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${listening || streaming ? 'animate-ping' : ''}`}
            style={{ background: 'var(--color-accent)' }}
          />
        </button>
      )}

      {/* Mobile backdrop when drawer is open */}
      {open && !pinned && (
        <div
          className="fixed inset-0 z-40 bg-black/45 sm:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Right-Side AI Copilot Drawer */}
      {open && (
        <aside
          role="dialog"
          aria-label="AI Copilot"
          className={drawerClass}
          style={{
            background: 'var(--color-bg-secondary)',
            borderLeft: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        >
          {/* Header (pr-14 on top row leaves clean clearance for the fixed top-right ApprovalBell) */}
          <div
            className="shrink-0"
            style={{ borderBottom: '1px solid var(--color-border)' }}
          >
            {/* Row 1: Persona Title + Active Screen + Close */}
            <div className="flex items-center justify-between gap-2 pl-4 pr-14 pt-3 pb-1.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)',
                    color: 'var(--color-accent)',
                  }}
                >
                  <Sparkles size={16} />
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold whitespace-nowrap">
                    {activePersona} Copilot
                  </span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-md font-medium shrink-0"
                    style={{
                      background: 'var(--color-bg-tertiary)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {screenCtx.screen}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Close AI Copilot (Esc)"
                aria-label="Close AI Copilot"
                className="p-1.5 rounded-lg shrink-0 cursor-pointer transition-colors"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Row 2: Hint + Action Controls */}
            <div className="flex items-center justify-between gap-2 px-4 pb-2.5">
              <p className="text-[11px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
                Talk or type · Ctrl+.
              </p>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (liveVoiceEnabled) {
                      setLiveVoiceEnabled(false);
                      stopListening();
                    } else {
                      setLiveVoiceEnabled(true);
                    }
                  }}
                  title={
                    liveVoiceEnabled
                      ? 'End continuous Live Voice (Alt+L)'
                      : 'Start hands-free Live Voice across pages (Alt+L)'
                  }
                  aria-label={liveVoiceEnabled ? 'End Live Voice' : 'Start Live Voice'}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors"
                  style={{
                    color: liveVoiceEnabled ? '#fff' : 'var(--color-text-secondary)',
                    background: liveVoiceEnabled
                      ? 'var(--color-accent)'
                      : 'var(--color-bg-tertiary)',
                  }}
                >
                  <AudioLines size={13} className={liveVoiceEnabled && !liveVoicePaused ? 'animate-pulse' : ''} />
                  <span>Live</span>
                </button>

                <button
                  type="button"
                  onClick={toggleVoiceReply}
                  title={voiceReplyEnabled ? 'Mute voice replies' : 'Speak replies aloud'}
                  aria-label={voiceReplyEnabled ? 'Mute voice replies' : 'Speak replies aloud'}
                  className="p-1.5 rounded-lg cursor-pointer transition-colors"
                  style={{
                    color: voiceReplyEnabled ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                    background: voiceReplyEnabled
                      ? 'color-mix(in srgb, var(--color-accent) 12%, transparent)'
                      : 'transparent',
                  }}
                >
                  {voiceReplyEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>

                <button
                  type="button"
                  onClick={togglePinned}
                  title={pinned ? 'Unpin drawer (overlay mode)' : 'Pin drawer side-by-side (wide screens)'}
                  aria-label={pinned ? 'Unpin drawer' : 'Pin drawer side-by-side'}
                  className="hidden xl:flex p-1.5 rounded-lg cursor-pointer transition-colors"
                  style={{
                    color: pinned ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                    background: pinned
                      ? 'color-mix(in srgb, var(--color-accent) 12%, transparent)'
                      : 'transparent',
                  }}
                >
                  {pinned ? <PinOff size={15} /> : <Pin size={15} />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    clearRestartTimer();
                    setLiveVoiceEnabled(false);
                    stopListening();
                    setOpen(false);
                    navigate('/ultron');
                  }}
                  title="Open full-screen Voice HUD"
                  aria-label="Open full-screen Voice HUD"
                  className="p-1.5 rounded-lg cursor-pointer transition-colors"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <Radio size={15} />
                </button>

                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      stopSpeaking();
                      clearMessages();
                    }}
                    title="Clear copilot chat"
                    aria-label="Clear copilot chat"
                    className="p-1.5 rounded-lg cursor-pointer transition-colors"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Route-Aware Quick Action Chips */}
          <div
            className="flex items-center gap-1.5 px-3.5 py-2 overflow-x-auto shrink-0"
            style={{ borderBottom: '1px solid var(--color-border)' }}
          >
            {screenCtx.chips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={streaming}
                onClick={() => void sendPrompt(chip.prompt, { spoken: false })}
                className="text-[11px] font-medium px-2.5 py-1 rounded-full whitespace-nowrap cursor-pointer transition-opacity disabled:opacity-50"
                style={{
                  background: 'var(--color-bg-tertiary)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text)',
                }}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Proactive Smart Nudge Banner (Plan 18 #8) */}
          {(() => {
            const visibleNudge = nudges.find((n) => !dismissedNudgeIds.includes(n.id));
            if (!visibleNudge) return null;
            return (
              <div
                className="flex items-center justify-between gap-2 px-3.5 py-2 text-[11px] shrink-0"
                style={{
                  background: 'color-mix(in srgb, var(--color-warning) 12%, transparent)',
                  borderBottom: '1px solid var(--color-border)',
                }}
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{visibleNudge.title}</div>
                  <div className="truncate opacity-80">{visibleNudge.detail}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void sendPrompt('Rebalance the rest of my day', { spoken: false })}
                    className="px-2 py-1 rounded-md font-semibold cursor-pointer"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    {visibleNudge.action_label}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedNudgeIds((p) => [...p, visibleNudge.id])}
                    aria-label="Dismiss nudge"
                    className="p-1 rounded-md cursor-pointer opacity-70"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Message Feed */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 min-h-0">
            {messages.length === 0 ? (
              <div
                className="rounded-xl p-4 text-xs space-y-2.5 mt-4"
                style={{
                  background: 'var(--color-bg-tertiary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <p className="font-semibold text-sm">Ask or command from any screen</p>
                <p style={{ color: 'var(--color-text-secondary)' }}>
                  Click the mic to talk or type below. I can read your calendar, check your to-do list, build your best day, add items, or run routines.
                </p>
                <ul className="space-y-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  <li>• &ldquo;What is my today&rsquo;s to-do list?&rdquo;</li>
                  <li>• &ldquo;What is in my calendar tomorrow?&rdquo;</li>
                  <li>• &ldquo;Prepare my best day&rdquo;</li>
                  <li>• &ldquo;Add gym 6 to 7 PM in my calendar&rdquo;</li>
                </ul>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words"
                    style={
                      msg.role === 'user'
                        ? {
                            background: 'color-mix(in srgb, var(--color-accent) 18%, var(--color-bg-tertiary))',
                            border: '1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)',
                            color: 'var(--color-text)',
                          }
                        : {
                            background: 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                            color: 'var(--color-text)',
                          }
                    }
                  >
                    {/* Tool activity pills */}
                    {msg.tools && msg.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-2">
                        {msg.tools.map((t, idx) => (
                          <span
                            key={`${t.name}-${idx}`}
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full"
                            style={{
                              background: 'var(--color-bg-secondary)',
                              border: '1px solid var(--color-border)',
                              color: 'var(--color-text-secondary)',
                            }}
                          >
                            {t.done ? (
                              <Check size={10} style={{ color: 'var(--color-accent)' }} />
                            ) : (
                              <Loader2 size={10} className="animate-spin" style={{ color: 'var(--color-accent)' }} />
                            )}
                            {t.label}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Message text */}
                    {msg.text ? (
                      <span>{msg.text}</span>
                    ) : msg.role === 'assistant' && !msg.error ? (
                      <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--color-text-secondary)' }}>
                        <Loader2 size={12} className="animate-spin" />
                        Thinking…
                      </span>
                    ) : null}

                    {/* Inline error banner */}
                    {msg.error && (
                      <div
                        className="mt-2 rounded-lg p-2 text-[11px] flex items-center justify-between gap-2"
                        style={{
                          background: 'color-mix(in srgb, var(--color-error) 12%, transparent)',
                          border: '1px solid color-mix(in srgb, var(--color-error) 30%, transparent)',
                          color: 'var(--color-text)',
                        }}
                      >
                        <span>{msg.error}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const lastUser = [...messages].reverse().find((m) => m.role === 'user');
                            if (lastUser) void sendPrompt(lastUser.text, { spoken: Boolean(lastUser.spoken) });
                          }}
                          className="inline-flex items-center gap-1 font-medium underline shrink-0 cursor-pointer"
                          style={{ color: 'var(--color-accent)' }}
                        >
                          <RotateCcw size={11} />
                          Retry
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Inline DayPilot Action / Plan Cards */}
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="w-full max-w-[92%] mt-2 space-y-2">
                      {msg.actions.map((card) => (
                        <div
                          key={card.id}
                          className="rounded-xl p-3 text-xs space-y-2"
                          style={{
                            background: 'var(--color-bg)',
                            border: '1px solid color-mix(in srgb, var(--color-accent) 35%, var(--color-border))',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded"
                              style={{
                                background: 'color-mix(in srgb, var(--color-accent) 16%, transparent)',
                                color: 'var(--color-accent)',
                              }}
                            >
                              {formatActionBadge(card.action_type)}
                            </span>
                            {card.status === 'applied' && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-semibold"
                                style={{ color: 'var(--color-accent)' }}
                              >
                                <Check size={11} />
                                {card.undone ? 'Undone' : 'Applied'}
                              </span>
                            )}
                            {card.status === 'dismissed' && (
                              <span className="text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
                                Dismissed
                              </span>
                            )}
                          </div>

                          <div className="font-medium">{card.title}</div>
                          {card.summary && card.summary !== card.title && (
                            <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                              {card.summary}
                            </p>
                          )}

                          {card.status === 'pending' && (
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => void handleApplyAction(card)}
                                className="px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
                                style={{
                                  background: 'var(--color-accent)',
                                  color: '#fff',
                                }}
                              >
                                {card.action_type === 'propose_day_plan' ? 'Apply Plan' : 'Apply'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDismissAction(card)}
                                className="px-3 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                                style={{
                                  background: 'var(--color-bg-tertiary)',
                                  color: 'var(--color-text-secondary)',
                                }}
                              >
                                Dismiss
                              </button>
                            </div>
                          )}

                          {card.status === 'applying' && (
                            <div className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                              <Loader2 size={12} className="animate-spin" />
                              Applying…
                            </div>
                          )}

                          {card.status === 'applied' && !card.undone && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={() => void handleUndoAction(card)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer underline"
                                style={{ color: 'var(--color-text-secondary)' }}
                              >
                                <Undo2 size={11} />
                                Undo
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Live Voice / Speaking Status Bar */}
          {(listening || speaking) && (
            <div
              className="flex items-center justify-between px-3.5 py-1.5 text-[11px] shrink-0"
              style={{
                background: 'color-mix(in srgb, var(--color-accent) 12%, transparent)',
                borderTop: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              <span className="truncate">
                {listening
                  ? interimTranscript
                    ? `Heard: "${interimTranscript}"`
                    : 'Listening… speak your request'
                  : 'Speaking reply…'}
              </span>
              {speaking && (
                <button
                  type="button"
                  onClick={stopSpeaking}
                  className="inline-flex items-center gap-1 font-semibold ml-2 shrink-0 cursor-pointer"
                  style={{ color: 'var(--color-accent)' }}
                >
                  <Square size={10} />
                  Stop
                </button>
              )}
            </div>
          )}

          {/* Composer Footer */}
          <div
            className="p-3 shrink-0"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            <div
              className="flex items-end gap-2 rounded-2xl px-3 py-2 transition-colors"
              style={{
                background: 'var(--color-bg-tertiary)',
                border: listening
                  ? '1px solid var(--color-accent)'
                  : '1px solid var(--color-border)',
              }}
            >
              <button
                type="button"
                onClick={toggleMic}
                disabled={streaming}
                title={listening ? 'Stop listening (Alt+M)' : 'Talk to AI (Alt+M)'}
                aria-label={listening ? 'Stop listening' : 'Talk to AI'}
                className={`p-2 rounded-lg shrink-0 cursor-pointer transition-all disabled:opacity-50 ${
                  listening ? 'animate-pulse' : ''
                }`}
                style={{
                  background: listening
                    ? 'var(--color-accent)'
                    : 'color-mix(in srgb, var(--color-accent) 14%, transparent)',
                  color: listening ? '#fff' : 'var(--color-accent)',
                }}
              >
                {listening ? <MicOff size={16} /> : <Mic size={16} />}
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={composerValue}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Ask or command… (Shift+Enter for new line)"
                className="flex-1 bg-transparent text-[13px] outline-none resize-none min-h-[36px] max-h-[220px] py-1.5 px-1 leading-relaxed"
                style={{ color: 'var(--color-text)', overflowY: 'hidden' }}
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopStream}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="p-2 rounded-lg shrink-0 cursor-pointer"
                  style={{
                    background: 'color-mix(in srgb, var(--color-error) 18%, transparent)',
                    color: 'var(--color-error)',
                  }}
                >
                  <Square size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void sendPrompt(input, { spoken: false })}
                  title="Send (Enter)"
                  aria-label="Send message"
                  className="p-2 rounded-lg shrink-0 cursor-pointer transition-opacity disabled:opacity-40"
                  style={{
                    background: 'var(--color-accent)',
                    color: '#fff',
                  }}
                >
                  <Send size={15} />
                </button>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Floating Mini Voice / Focus Pill when drawer is collapsed */}
      {!open && !pillDismissed && (liveVoiceEnabled || speaking || Boolean(activeFocus)) && (
        <CopilotFloatingPill
          personaName={activePersona}
          listening={listening}
          streaming={streaming}
          speaking={speaking}
          paused={liveVoicePaused}
          liveVoiceActive={liveVoiceEnabled}
          interimTranscript={interimTranscript}
          statusText={lastStatusText}
          pendingAction={latestPendingAction}
          activeFocus={activeFocus}
          onTogglePause={() => {
            if (!liveVoiceEnabled) {
              setLiveVoiceEnabled(true);
              return;
            }
            if (liveVoicePaused) {
              setLiveVoicePaused(false);
            } else {
              setLiveVoicePaused(true);
              stopListening();
            }
          }}
          onStopSpeaking={stopSpeaking}
          onOpenDrawer={() => setOpen(true)}
          onEndLiveVoice={() => {
            clearRestartTimer();
            stopSpeaking();
            stopListening();
            setLiveVoiceEnabled(false);
            setPillDismissed(true);
          }}
          onApplyAction={(card) => void handleApplyAction(card)}
          onDismissAction={(card) => void handleDismissAction(card)}
          onToggleFocus={() => {
            if (!activeFocus) return;
            const act = activeFocus.status === 'running' ? 'pause' : 'resume';
            void daypilotApi
              .actionFocus(act)
              .then(() => dispatchDayPilotRefresh())
              .catch(() => toast.error('Could not update focus timer'));
          }}
          onParkDistraction={(note) => {
            void daypilotApi
              .addDistraction(note)
              .then(() => {
                toast.success(`Parked distraction: ${note}`);
                dispatchDayPilotRefresh();
              })
              .catch(() => toast.error('Could not park distraction'));
          }}
        />
      )}
    </>
  );
}
