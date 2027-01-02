import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const saved: Record<string, string> = {};
vi.stubGlobal('location', { search: '', protocol: 'http:', hostname: 'localhost', port: '', host: 'localhost', origin: 'http://localhost' });
vi.stubGlobal('window', globalThis);
vi.stubGlobal('localStorage', { getItem: (k: string) => saved[k] ?? null, setItem: () => undefined, removeItem: () => undefined });
afterAll(() => vi.unstubAllGlobals());
let UltronPage: typeof import('./UltronPage').UltronPage;
// The first import is slow (the whole HUD); it happens once, after the stubs above.
beforeAll(async () => {
  ({ UltronPage } = await import('./UltronPage'));
}, 60_000);

/** The HUD's root element, as rendered with these saved settings. */
function root(settings: Record<string, unknown>) {
  saved['ultron.settings'] = JSON.stringify({ ultron: 2, ...settings });
  saved['ultron.toured'] = '1';
  const page = renderToStaticMarkup(<MemoryRouter><UltronPage /></MemoryRouter>);
  return /<div class="(jv [^"]*)" style="([^"]*)"/.exec(page)!;
}

it('looks as before with nothing saved: the preset accent, no appearance classes', () => {
  const [, cls, style] = root({});
  expect(style).toBe('--acc:#ff2a1f');
  expect(cls).not.toContain('jv-no-');
});

it('uses a picked colour, and lifts a dark one so text in it reads', () => {
  expect(root({ accentHex: '#3ee6ff' })[2]).toBe('--acc:#3ee6ff');
  const dark = root({ accentHex: '#202020' })[2];
  expect(dark).toMatch(/^--acc:#[0-9a-f]{6}$/);
  expect(dark).not.toBe('--acc:#202020');
});

it('drops a saved colour that is not #rrggbb and keeps the preset', () => {
  for (const accentHex of ['red', '#fff', 7, '#3ee6ffaa']) expect(root({ accent: 'neon', accentHex })[2]).toBe('--acc:#2f9bff');
});

it('turns off only the switches that are off', () => {
  const [, cls] = root({ glow: false, grid: false, wash: 'no', brackets: 1 });
  expect(cls).toContain(' jv-no-glow');
  expect(cls).toContain(' jv-no-grid');
  expect(cls).not.toContain('jv-no-wash'); // not a boolean: dropped, back to the default
  expect(cls).not.toContain('jv-no-brackets');
});
