import { describe, expect, it } from 'vitest';
import {
  DONE_MS, ERROR_MS, ORB_PARAMS, OrbParams, PARAM_NAMES, WAKE_MS, demoFrame, personaDemoStep, resolveOrbState, splitStatusFrames, splitStatusSegments,
  type OrbInputs,
} from './orbStates';

const base: OrbInputs = {
  phase: 'idle', effort: 'easy', tools: 0, wakeAt: -Infinity, doneAt: -Infinity, errorAt: -Infinity, now: 10_000,
};

describe('resolveOrbState', () => {
  it('follows the HUD phase', () => {
    expect(resolveOrbState(base)).toBe('idle');
    expect(resolveOrbState({ ...base, phase: 'listening' })).toBe('listen');
    expect(resolveOrbState({ ...base, phase: 'speaking' })).toBe('speak');
  });

  it('shows thinking effort, and tool use while a tool runs', () => {
    expect(resolveOrbState({ ...base, phase: 'thinking' })).toBe('easy');
    expect(resolveOrbState({ ...base, phase: 'thinking', effort: 'hard' })).toBe('hard');
    expect(resolveOrbState({ ...base, phase: 'thinking', effort: 'normal', tools: 1 })).toBe('tool');
  });

  it('holds the one-off beats for their time, error first', () => {
    const now = base.now;
    expect(resolveOrbState({ ...base, phase: 'thinking', wakeAt: now - 100 })).toBe('wake');
    expect(resolveOrbState({ ...base, phase: 'thinking', wakeAt: now - WAKE_MS - 1 })).toBe('easy');
    expect(resolveOrbState({ ...base, phase: 'listening', doneAt: now - 500 })).toBe('success');
    expect(resolveOrbState({ ...base, phase: 'listening', doneAt: now - DONE_MS - 1 })).toBe('listen');
    expect(resolveOrbState({ ...base, phase: 'speaking', errorAt: now - 100, wakeAt: now - 50 })).toBe('error');
    expect(resolveOrbState({ ...base, errorAt: now - ERROR_MS - 1 })).toBe('idle');
  });
});

describe('OrbParams', () => {
  it('has a full row for every state', () => {
    for (const row of Object.values(ORB_PARAMS)) expect(row).toHaveLength(PARAM_NAMES.length);
  });

  it('eases toward the target without snapping', () => {
    const p = new OrbParams(0.3);
    p.step('hard', 1 / 60);
    const first = p.get('morph');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.1);
    for (let i = 0; i < 240; i++) p.step('hard', 1 / 60);
    expect(p.get('morph')).toBeCloseTo(1, 3);
    expect(p.get('ember')).toBeCloseTo(1, 3);
  });
});

describe('splitStatusFrames', () => {
  it('passes plain text through', () => {
    expect(splitStatusFrames('Done, sir.')).toEqual({ text: 'Done, sir.', events: [], rest: '' });
  });

  it('takes frames out of the text', () => {
    const chunk = '\x1e{"type":"effort","level":"normal","round":1}\nOpening \x1e{"type":"tool","name":"open_app","phase":"start"}\nit.';
    const out = splitStatusFrames(chunk);
    expect(out.text).toBe('Opening it.');
    expect(out.events).toEqual([
      { type: 'effort', level: 'normal', round: 1 },
      { type: 'tool', name: 'open_app', phase: 'start' },
    ]);
    expect(out.rest).toBe('');
  });

  it('keeps a frame split across chunks for the next read', () => {
    const a = splitStatusFrames('Hi \x1e{"type":"to');
    expect(a.text).toBe('Hi ');
    expect(a.events).toEqual([]);
    const b = splitStatusFrames(a.rest + 'ol","name":"x","phase":"end"}\nthere');
    expect(b.text).toBe('there');
    expect(b.events).toEqual([{ type: 'tool', name: 'x', phase: 'end' }]);
  });

  it('drops a malformed frame instead of speaking it', () => {
    expect(splitStatusFrames('a\x1e{oops\nb')).toEqual({ text: 'ab', events: [], rest: '' });
  });
});

describe('splitStatusSegments', () => {
  it('preserves exact order between multi-speaker council events and text', () => {
    const chunk =
      '\x1e{"type":"council","ids":["vision","ultron"]}\n' +
      '\x1e{"type":"persona","id":"vision","council":true,"persist":false}\n' +
      'Vision speaks.' +
      '\x1e{"type":"speaker_end","id":"vision"}\n\n' +
      '\x1e{"type":"persona","id":"ultron","council":true,"persist":false}\n' +
      'Ultron replies.';
    const out = splitStatusSegments(chunk);
    expect(out.rest).toBe('');
    expect(out.segments).toEqual([
      { kind: 'event', event: { type: 'council', ids: ['vision', 'ultron'] } },
      { kind: 'event', event: { type: 'persona', id: 'vision', council: true, persist: false } },
      { kind: 'text', text: 'Vision speaks.' },
      { kind: 'event', event: { type: 'speaker_end', id: 'vision' } },
      { kind: 'text', text: '\n' },
      { kind: 'event', event: { type: 'persona', id: 'ultron', council: true, persist: false } },
      { kind: 'text', text: 'Ultron replies.' },
    ]);
  });
});

describe('demoFrame', () => {
  it('walks every state in order and loops', () => {
    expect(demoFrame(0).state).toBe('idle');
    expect(demoFrame(2.7).state).toBe('wake');
    expect(demoFrame(2.7).sinceWake).toBeCloseTo(0.1, 5);
    expect(demoFrame(17.5).state).toBe('speak');
    expect(demoFrame(17.5).amp).toBeGreaterThan(0);
    expect(demoFrame(23.0).state).toBe('error');
    expect(demoFrame(24.2 + 0.5).state).toBe('idle');
  });
});

describe('personaDemoStep', () => {
  it('cycles across personas every 3 seconds and wraps cleanly', () => {
    expect(personaDemoStep(0, 7)).toEqual({ index: 0, local: 0 });
    expect(personaDemoStep(3.5, 7)).toEqual({ index: 1, local: 0.5 });
    expect(personaDemoStep(21.5, 7)).toEqual({ index: 0, local: 0.5 });
  });
});
