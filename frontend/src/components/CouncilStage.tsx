import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { drawSphere, fire, makeMesh } from '../lib/neuralSphere';

export type CouncilMember = {
  id: string;
  name: string;
  spaced_name: string;
  accent: string;
  role_badge?: string;
  tagline: string;
};

function CouncilOrb({
  accent,
  active,
  thinking,
  levelRef,
}: {
  accent: string;
  active: boolean;
  thinking: boolean;
  levelRef: React.MutableRefObject<number>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const mesh = makeMesh(260, 80, 3, 40);
    let raf = 0;
    let wasActive = false;

    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = canvas.clientWidth || 160;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = canvas.height = Math.round(size * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);

      if (active && !wasActive) {
        fire(mesh, 10, 5);
      }
      wasActive = active;

      const lvl = active ? Math.max(0.18, levelRef.current) : thinking ? 0.12 : 0.02;
      const rate = active ? 0.15 + lvl * 0.65 : thinking ? 0.25 : 0.015;
      if (Math.random() < rate) fire(mesh, active ? 2 : 1, 4);
      drawSphere(g, mesh, size / 2, size * 0.34, t, lvl, accent);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [accent, active, thinking, levelRef]);

  return <canvas ref={ref} className="jv-council-canvas" />;
}

function CouncilEq({
  active,
  levelRef,
}: {
  active: boolean;
  levelRef: React.MutableRefObject<number>;
}) {
  const barsRef = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const step = (t: number) => {
      raf = requestAnimationFrame(step);
      const lvl = Math.max(0.18, levelRef.current);
      for (let i = 0; i < 5; i++) {
        const el = barsRef.current[i];
        if (!el) continue;
        const env = 1 - Math.abs(i - 2) * 0.22;
        const wave = 0.55 + 0.45 * Math.sin(t / 70 + i * 1.15);
        const sy = Math.max(0.2, Math.min(1, 0.2 + lvl * 0.9 * env * wave));
        el.style.transform = `scaleY(${sy.toFixed(3)})`;
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [active, levelRef]);

  return (
    <span className="jv-council-eq" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} ref={(el) => { barsRef.current[i] = el; }} />
      ))}
    </span>
  );
}

export function CouncilStage({
  topic,
  members,
  texts,
  activeSpeakerId,
  streamingSpeakerId,
  phase,
  levelRef,
  onClose,
}: {
  topic: string;
  members: CouncilMember[];
  texts: Record<string, string>;
  activeSpeakerId: string | null;
  streamingSpeakerId: string | null;
  phase: 'idle' | 'listening' | 'thinking' | 'speaking';
  levelRef: React.MutableRefObject<number>;
  onClose: () => void;
}) {
  return (
    <section className="jv-council-stage" aria-label="Mindspace Council Split Screen">
      <div className="jv-council-bar">
        <div>
          <small className="jv-badge">Council Mode</small>
          <span className="jv-council-topic">{topic || 'Mindspace Debate'}</span>
        </div>
        <button
          type="button"
          className="jv-copy-btn"
          onClick={onClose}
          aria-label="Exit Council Split View"
          title="Return to single core view"
        >
          <X size={14} />
          <span>Exit Split View</span>
        </button>
      </div>

      <div
        className="jv-council-grid"
        style={{ '--cols': Math.max(2, Math.min(3, members.length)) } as React.CSSProperties}
      >
        {members.map((m) => {
          const isSpeaking = activeSpeakerId === m.id && phase === 'speaking';
          const isThinking = streamingSpeakerId === m.id && !isSpeaking;
          const status = isSpeaking ? 'Speaking' : isThinking ? 'Thinking' : texts[m.id] ? 'Ready' : 'Listening';
          return (
            <article
              key={m.id}
              className={`jv-council-pane ${isSpeaking ? 'speaking' : isThinking ? 'thinking' : ''}`}
              style={{ '--pcol': m.accent } as React.CSSProperties}
            >
              <header className="jv-council-head">
                <div>
                  <div className="jv-council-name">{m.spaced_name}</div>
                  <small className="jv-council-role">{m.role_badge || 'AI'} · {m.name}</small>
                </div>
                <span className={`jv-council-state ${isSpeaking ? 'on' : ''}`}>
                  {isSpeaking ? <CouncilEq active={isSpeaking} levelRef={levelRef} /> : <i />}
                  {status}
                </span>
              </header>

              <div className="jv-council-orb-wrap">
                <svg viewBox="0 0 200 200" className="jv-council-rings" aria-hidden>
                  <circle cx="100" cy="100" r="90" strokeWidth="2" strokeDasharray="16 8" opacity=".4" />
                  <circle cx="100" cy="100" r="74" strokeWidth="1.5" strokeDasharray="60 30" opacity=".6" />
                </svg>
                <CouncilOrb accent={m.accent} active={isSpeaking} thinking={isThinking} levelRef={levelRef} />
              </div>

              <div className="jv-council-speech">
                {texts[m.id] ? (
                  <p>
                    {texts[m.id]}
                    {streamingSpeakerId === m.id && <span className="jv-council-caret" aria-hidden />}
                  </p>
                ) : (
                  <p className="jv-hint">
                    {isThinking ? 'Formulating response…' : 'Awaiting turn…'}
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
