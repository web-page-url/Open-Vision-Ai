import { describe, expect, it } from 'vitest';

import { ACCENT_L_MAX, ACCENT_L_MIN, contrast, isAccentHex, isGreyish, oklchToRgb, parseHex, readableAccent, rgbToOklch, toHex } from './accent';

const BLACK = [0, 0, 0] as const;
const HUD_BG = parseHex('#070203')!;

describe('isAccentHex', () => {
  it('takes what <input type="color"> gives', () => {
    expect(isAccentHex('#3ee6ff')).toBe(true);
    expect(isAccentHex('#3EE6FF')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const v of ['', '3ee6ff', '#3e6', '#3ee6ffaa', 'red', '#gggggg', 42, null, undefined, {}]) expect(isAccentHex(v)).toBe(false);
  });
});

describe('parseHex / toHex', () => {
  it('round-trips', () => {
    expect(parseHex('#ff2a1f')).toEqual([255, 42, 31]);
    expect(toHex([255, 42, 31])).toBe('#ff2a1f');
    expect(parseHex('nope')).toBeNull();
  });

  it('clamps and rounds channels', () => {
    expect(toHex([300, -4, 127.6])).toBe('#ff0080');
  });
});

describe('OKLCH', () => {
  it('round-trips an in-gamut colour', () => {
    for (const hex of ['#3ee6ff', '#ff2a1f', '#ffc247', '#808080']) {
      const [L, C, H] = rgbToOklch(parseHex(hex)!);
      expect(toHex(oklchToRgb(L, C, H))).toBe(hex);
    }
  });

  it('lowers chroma to stay in gamut instead of clipping', () => {
    const rgb = oklchToRgb(0.7, 0.4, 150);
    for (const c of rgb) expect(c).toBeGreaterThanOrEqual(0);
    for (const c of rgb) expect(c).toBeLessThanOrEqual(255);
  });
});

describe('isGreyish', () => {
  it('is true only for colours with almost no hue', () => {
    for (const g of ['#202020', '#808080', '#ffffff', '#000000']) expect(isGreyish(g)).toBe(true);
    for (const c of ['#ff2a1f', '#2f9bff', '#3ee6ff', '#ffc247', '#3dffa8', '#b388ff', '#ff4d5e']) expect(isGreyish(c)).toBe(false);
  });
});

describe('readableAccent', () => {
  it('keeps a colour that already reads on black', () => {
    expect(readableAccent('#3ee6ff')).toBe('#3ee6ff');
    expect(readableAccent('#FF2A1F')).toBe('#ff2a1f');
  });

  it('lifts a very dark pick until text in it reads on the HUD', () => {
    for (const dark of ['#202020', '#000000', '#1a0033', '#300000', '#001a10']) {
      const shown = parseHex(readableAccent(dark))!;
      expect(rgbToOklch(shown)[0]).toBeGreaterThanOrEqual(ACCENT_L_MIN - 0.005);
      expect(contrast(shown, BLACK)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(shown, HUD_BG)).toBeGreaterThanOrEqual(4.3);
    }
  });

  it('tones down a near-white pick so it still reads as a colour', () => {
    for (const light of ['#ffffff', '#fffde0']) {
      const shown = parseHex(readableAccent(light))!;
      expect(rgbToOklch(shown)[0]).toBeLessThanOrEqual(ACCENT_L_MAX + 0.005);
      expect(contrast(shown, BLACK)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the hue of the pick', () => {
    const [, , before] = rgbToOklch(parseHex('#1a0033')!);
    const [, , after] = rgbToOklch(parseHex(readableAccent('#1a0033'))!);
    expect(Math.abs(after - before)).toBeLessThan(3);
  });

  it('falls back to the Ultron red for an invalid value', () => {
    expect(readableAccent('nope')).toBe('#ff2a1f');
  });
});
