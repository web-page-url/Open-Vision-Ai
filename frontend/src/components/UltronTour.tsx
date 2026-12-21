import { useEffect, useRef, useState } from 'react';
import { Check, Mic, Square, Volume2 } from 'lucide-react';
import { authHeaders } from '../lib/api';

/** First-run tour of the Ultron window; step VOICE records the owner's voiceprint. */
export const VOICE = 5;
const MAX_MS = 10000;

export type TourPersona = {
  id: string;
  name: string;
  accent: string;
  role_badge?: string;
  tagline: string;
  greeting: string;
};

type Clip = { blob: Blob; secs: number };
type Voice = { lines: string[]; enrolled: boolean } | null;

// What the assistant can do, grouped, with dynamic persona wake word examples.
function buildSkills(wake: string): Array<[string, string, string]> {
  return [
    ['Everyday', 'Weather, web search, news, reminders, your Google Calendar, a morning brief', `“${wake}, remind me at 6 to call mom”`],
    ['Mail', 'Reads your unread Gmail and drafts replies; nothing is sent until you say yes', `“${wake}, any new email?”`],
    ['Your PC', 'Opens and closes apps and sites, finds and moves files, music and volume, brightness, lock, sleep, startup apps, clean temp files', `“${wake}, open Spotify and turn the volume up”`],
    ['Screen and browser', 'Reads what is on your screen, drives a browser (open, click, type, read pages)', `“${wake}, what is on my screen?”`],
    ['System', 'Live CPU, memory, graphics and app usage; a full system check scored in percent', `“${wake}, system check please”`],
    ['Memory', 'Remembers facts you tell it, recalls or forgets them', `“${wake}, remember I live in Pune”`],
    ['Itself', 'Runs its own regression tests, checks the health of your PC, and restarts itself', `“${wake}, run a self test”`],
    ['Security', 'Bug-bounty recon on programs you are authorized for, with findings and a report', `“${wake}, start a bug bounty on example.com”`],
    ['Your voice', 'Answers only your voice once it has learned it. Reset it any time in Settings', `“${wake}, learn my voice” · “forget my voice”`],
  ];
}

export function UltronTour({
  start,
  onClose,
  personaName = 'Ultron',
  wakeWord = 'Ultron',
  activePersonaId = 'ultron',
  personas = [],
  onSelectPersona,
  onPreviewPersona,
}: {
  start: number;
  onClose: () => void;
  personaName?: string;
  wakeWord?: string;
  activePersonaId?: string;
  personas?: TourPersona[];
  onSelectPersona?: (id: string) => void;
  onPreviewPersona?: (p: TourPersona) => void;
}) {
  const SKILLS = buildSkills(wakeWord);
  const [step, setStep] = useState(start);
  const [voice, setVoice] = useState<Voice>(null);
  useEffect(() => {
    fetch('/v1/ultron/voice', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setVoice(d))
      .catch(() => undefined);
  }, []);
  const steps = ['Welcome', 'Choose Your AI', 'Talking', 'What I can do', 'Your screen', 'Your voice', 'Ready'];
  const last = step === steps.length - 1;
  // Skipping or finishing without a voiceprint still asks for one (it's what keeps
  // Ultron from obeying its own voice, videos and other people). "Later" on that step closes.
  const close = () => (voice && !voice.enrolled && step !== VOICE ? setStep(VOICE) : onClose());
  return (
    <div className="jv-scrim jv-tour-scrim">
      <section className="jv-panel jv-tour" role="dialog" aria-modal="true" aria-label={`Setup: ${steps[step]}`}>
        <div className="jv-tour-dots" aria-hidden>
          {steps.map((s, i) => <span key={s} className={i === step ? 'on' : i < step ? 'done' : ''} />)}
        </div>
        <small className="jv-tour-count">Step {step + 1} of {steps.length} · {steps[step]}</small>
        {step === 0 && (
          <>
            <h2>I'm {personaName}</h2>
            <p>Your assistant on this PC. I answer questions, run your PC, read your mail, set reminders and check on your system, all by voice. Switch between Ultron, J.A.R.V.I.S., F.R.I.D.A.Y., Vision, E.D.I.T.H., Jocasta, and Karen anytime in Settings or by voice.</p>
            <p>This quick setup shows you around and learns your voice, so I only take orders from you. It takes about a minute.</p>
          </>
        )}
        {step === 1 && (
          <>
            <h2>Meet Your Mindspace</h2>
            <p>Pick your starter AI—each has its own voice, color core, and personality. You can also say <b>“Ask Ultron and Jarvis...”</b> to hear them debate together.</p>
            <div className="jv-tour-roster">
              {personas.map((item) => (
                <div
                  key={item.id}
                  className={`jv-roster-mini ${item.id === activePersonaId ? 'on' : ''}`}
                  style={{ '--pcol': item.accent } as React.CSSProperties}
                >
                  <button
                    type="button"
                    className="jv-roster-pick"
                    onClick={() => onSelectPersona?.(item.id)}
                  >
                    <span className="jv-roster-dot" />
                    <div>
                      <strong>{item.name}</strong>
                      {item.role_badge && <small className="jv-badge">{item.role_badge}</small>}
                      <span>{item.tagline}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="jv-icon jv-roster-prev"
                    onClick={() => onPreviewPersona?.(item)}
                    aria-label={`Preview ${item.name} voice`}
                    title={`Hear ${item.name}`}
                  >
                    <Volume2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h2>Talking to me</h2>
            <ul>
              <li>Start with <b>“{wakeWord}”</b> (or any character name when auto-summon is on), then ask. For a minute after I answer, just keep talking.</li>
              <li>Press <kbd>Space</kbd>, click the orb, or toggle <b>Hands-free</b> to listen without pressing a button.</li>
              <li>Talk over me, or say <b>“stop”</b>, to cut me off.</li>
              <li>Prefer typing? Use the box at the bottom.</li>
              <li>Anything that sends, deletes, pays or posts waits for your <b>“yes”</b>.</li>
            </ul>
          </>
        )}
        {step === 3 && (
          <>
            <h2>What I can do</h2>
            <dl className="jv-skills">
              {SKILLS.map(([name, what, ex]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{what}<small>{ex}</small></dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {step === 4 && (
          <>
            <h2>Your screen</h2>
            <ul>
              <li><b>Left:</b> the transcript of what we said.</li>
              <li><b>Right:</b> System (CPU, memory, graphics, brain speed), Now (what I'm doing) and Self test.</li>
              <li>Click a card's title to fold it away.</li>
              <li><b>Top right:</b> Mindspace roster, activity log, and Settings.</li>
            </ul>
          </>
        )}
        {step === VOICE && <VoiceSetup voice={voice} setVoice={setVoice} />}
        {last && (
          <>
            <h2>You're set</h2>
            <p>Try saying:</p>
            <ul>
              <li>“{wakeWord}, what's the weather?”</li>
              <li>“{wakeWord}, system check please.”</li>
              <li>“Ask Ultron and Jarvis what they think of this.”</li>
              <li>“Switch to Friday” (or Jarvis, Vision, Edith, Jocasta, Karen)</li>
            </ul>
            <p>Press <kbd>Space</kbd> or turn on <b>Hands-free</b> below the orb to start listening.</p>
          </>
        )}
        <footer className="jv-tour-foot">
          {!last && <button className="jv-reset" onClick={step === VOICE ? onClose : close}>{step === VOICE ? 'Later' : 'Skip setup'}</button>}
          <span />
          {step > 0 && <button className="jv-reset" onClick={() => setStep(step - 1)}>Back</button>}
          <button className="jv-reset jv-go" onClick={() => (last ? close() : setStep(step + 1))} autoFocus>
            {last ? 'Finish' : 'Next'}
          </button>
        </footer>
      </section>
    </div>
  );
}

function VoiceSetup({ voice, setVoice }: { voice: Voice; setVoice: (v: Voice) => void }) {
  const lines = voice?.lines ?? [];
  const enrolled = !!voice?.enrolled;
  const setEnrolled = (e: boolean) => setVoice({ lines, enrolled: e });
  const [clips, setClips] = useState<(Clip | null)[]>([null, null, null]);
  const [rec, setRec] = useState<number | null>(null); // line being recorded
  const [secs, setSecs] = useState(0);
  const [status, setStatus] = useState('');
  const recRef = useRef<{ r: MediaRecorder; stream: MediaStream; t0: number; timer: number } | null>(null);

  useEffect(() => () => recRef.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const stop = () => recRef.current?.r.state === 'recording' && recRef.current.r.stop();

  const record = async (i: number) => {
    if (rec !== null) return stop();
    setStatus('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && parts.push(e.data);
      const t0 = performance.now();
      r.onstop = () => {
        clearInterval(recRef.current?.timer);
        stream.getTracks().forEach((t) => t.stop());
        const s = (performance.now() - t0) / 1000;
        recRef.current = null;
        setRec(null);
        if (s < 1.5) return setStatus('That was too short. Press record, read the whole sentence, then stop.');
        setClips((c) => c.map((x, j) => (j === i ? { blob: new Blob(parts, { type: r.mimeType }), secs: s } : x)));
      };
      r.start();
      const timer = window.setInterval(() => {
        const ms = performance.now() - t0;
        setSecs(ms / 1000);
        if (ms > MAX_MS) r.stop();
      }, 100);
      recRef.current = { r, stream, t0, timer };
      setSecs(0);
      setRec(i);
    } catch (e) {
      setStatus(`Microphone unavailable: ${(e as Error).message}`);
    }
  };

  const save = async () => {
    const form = new FormData();
    clips.forEach((c, i) => c && form.append(`clip${i}`, c.blob, `clip${i}.webm`));
    setStatus('Learning your voice…');
    try {
      const r = await fetch('/v1/ultron/voice', { method: 'POST', headers: authHeaders(), body: form });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.detail || `error ${r.status}`);
      setEnrolled(true);
      setClips([null, null, null]);
      setStatus('Done. From now on I only take orders from your voice.');
    } catch (e) {
      setStatus(`Couldn't save it: ${(e as Error).message}`);
    }
  };

  const forget = async () => {
    await fetch('/v1/ultron/voice', { method: 'DELETE', headers: authHeaders() }).catch(() => undefined);
    setEnrolled(false);
    setStatus('Forgotten. I answer any voice until you record again.');
  };

  const next = clips.findIndex((c) => !c);
  return (
    <>
      <h2>Your voice</h2>
      <p>
        {enrolled
          ? 'I already know your voice. Record again to replace it.'
          : 'Read each sentence out loud in your normal voice. I use them to tell you apart from my own voice, videos and other people.'}
      </p>
      <ol className="jv-voice">
        {(lines.length ? lines : ['…', '…', '…']).map((line, i) => (
          <li key={i} className={rec === i ? 'rec' : clips[i] ? 'ok' : i === next ? 'next' : ''}>
            <span className="jv-voice-line">“{line}”</span>
            <button
              className="jv-icon"
              onClick={() => void record(i)}
              disabled={!lines.length || (rec !== null && rec !== i)}
              aria-label={rec === i ? 'Stop recording' : clips[i] ? 'Record again' : 'Record'}
            >
              {rec === i ? <Square size={16} /> : clips[i] ? <Check size={16} /> : <Mic size={16} />}
            </button>
            {rec === i && <small className="jv-voice-rec">● Recording {secs.toFixed(1)} s · click to stop</small>}
          </li>
        ))}
      </ol>
      <div className="jv-voice-actions">
        <button className="jv-reset jv-go" onClick={() => void save()} disabled={next !== -1 || rec !== null}>
          Save as my voice
        </button>
        {enrolled && <button className="jv-reset" onClick={() => void forget()}>Reset my voice</button>}
      </div>
      <p className="jv-voice-status" role="status">{status}</p>
    </>
  );
}
