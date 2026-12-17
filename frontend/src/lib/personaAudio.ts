/**
 * Procedural WebAudio sci-fi boot chimes for VisionQuest personas.
 * Zero external audio assets; fails silently if audio is unavailable.
 */

export type ChimeSpec = {
  wave?: OscillatorType;
  freqs?: number[];
  dur?: number;
};

let sharedCtx: AudioContext | null = null;

export function playPersonaChime(chime?: ChimeSpec, existingCtx?: AudioContext | null): void {
  try {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const ctx = existingCtx ?? sharedCtx ?? (AudioCtor ? new AudioCtor() : null);
    if (!ctx) return;
    if (!existingCtx) sharedCtx = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const freqs = chime?.freqs?.length ? chime.freqs : [440, 660];
    const dur = Math.max(0.15, Math.min(0.8, chime?.dur ?? 0.3));
    const wave: OscillatorType = chime?.wave === 'sawtooth' || chime?.wave === 'triangle' || chime?.wave === 'square' ? chime.wave : 'sine';
    const now = ctx.currentTime;
    const step = dur / Math.max(1, freqs.length);

    freqs.forEach((freq, idx) => {
      const t0 = now + idx * step * 0.72;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(Math.max(60, Math.min(2400, freq)), t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.055, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + step * 1.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + step * 1.2);
    });
  } catch {
    /* ignore audio errors */
  }
}
