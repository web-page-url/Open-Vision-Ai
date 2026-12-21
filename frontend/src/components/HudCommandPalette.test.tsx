import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HudCommandPalette, filterPaletteItems, type PaletteItem } from './HudCommandPalette';

const ITEMS: PaletteItem[] = [
  { id: 'p-ultron', group: 'Persona', label: 'Switch to Ultron', hint: 'Tactical', color: '#ff2a1f', onSelect: vi.fn() },
  { id: 'p-friday', group: 'Persona', label: 'Switch to F.R.I.D.A.Y.', hint: 'Operator', color: '#22d3ee', onSelect: vi.fn() },
  { id: 'a-vram', group: 'System', label: 'Stop Local LLM / Free VRAM', keywords: 'ollama gpu memory', onSelect: vi.fn() },
];

describe('HudCommandPalette', () => {
  it('filters commands across label, group, hint, and keywords', () => {
    expect(filterPaletteItems(ITEMS, '')).toHaveLength(3);
    expect(filterPaletteItems(ITEMS, 'friday').map((i) => i.id)).toEqual(['p-friday']);
    expect(filterPaletteItems(ITEMS, 'ollama vram').map((i) => i.id)).toEqual(['a-vram']);
    expect(filterPaletteItems(ITEMS, 'nonexistent')).toEqual([]);
  });

  it('renders accessible dialog markup with command options', () => {
    const html = renderToStaticMarkup(<HudCommandPalette items={ITEMS} onClose={() => undefined} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Switch to Ultron');
    expect(html).toContain('Stop Local LLM / Free VRAM');
  });
});
