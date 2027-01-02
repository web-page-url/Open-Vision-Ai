/**
 * A custom accent colour, made safe to use on the HUD's near-black background.
 *
 * Any colour can be picked. It is moved in OKLCH (perceptual lightness, chroma, hue) so that
 * accent-coloured text still reads: lightness is kept between 0.60 and 0.86, which in OKLCH means
 * a contrast of at least about 4.5:1 against #000 whatever the hue, and chroma is lowered to fit
 * the sRGB gamut so the colour never clips. The hue the user chose is kept.
 * The preset accents are used as they are; only a picked colour goes through here.
 */

export type RGB = readonly [number, number, number];

export const ACCENT_L_MIN = 0.6;
export const ACCENT_L_MAX = 0.86;

/** A saved custom accent: '#' and 6 hex digits, as `<input type="color">` gives it. */
export const isAccentHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

export function parseHex(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklch([r, g, b]: RGB): [number, number, number] {
  const [lr, lg, lb] = [r / 255, g / 255, b / 255].map(toLin);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

/** OKLCH to linear sRGB; components may fall outside 0..1 when out of gamut. */
function oklchToLinear(L: number, C: number, H: number): [number, number, number] {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (v: number[]) => v.every((c) => c >= -1e-4 && c <= 1 + 1e-4);

/** OKLCH to sRGB 0-255, lowering chroma (never hue or lightness) until it fits the gamut. */
export function oklchToRgb(L: number, C: number, H: number): RGB {
  let lo = 0;
  let hi = C;
  let lin = oklchToLinear(L, C, H);
  if (!inGamut(lin)) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(L, mid, H))) lo = mid;
      else hi = mid;
    }
    lin = oklchToLinear(L, lo, H);
  }
  return lin.map((c) => toSrgb(Math.min(1, Math.max(0, c))) * 255) as unknown as RGB;
}

export function luminance([r, g, b]: RGB): number {
  const [lr, lg, lb] = [r / 255, g / 255, b / 255].map(toLin);
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** True for a colour with almost no hue (grey, black, white). The neural orb turns its red toward the
 * accent's hue, and a grey has none to turn to, so the orb keeps its own red for these. */
export const isGreyish = (hex: string): boolean => {
  const rgb = parseHex(hex);
  return !rgb || rgbToOklch(rgb)[1] < 0.03;
};

/** The picked colour as the HUD shows it: same hue, lightness kept readable on black. */
export function readableAccent(hex: string): string {
  const picked = parseHex(hex);
  if (!picked) return '#ff2a1f';
  const [L, C, H] = rgbToOklch(picked);
  if (L >= ACCENT_L_MIN && L <= ACCENT_L_MAX) return toHex(picked);
  return toHex(oklchToRgb(Math.min(ACCENT_L_MAX, Math.max(ACCENT_L_MIN, L)), C, H));
}
