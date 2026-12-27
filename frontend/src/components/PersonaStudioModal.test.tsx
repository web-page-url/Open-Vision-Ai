import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PersonaStudioModal, slugifyPersonaId } from './PersonaStudioModal';

describe('PersonaStudioModal', () => {
  it('slugifies persona names cleanly', () => {
    expect(slugifyPersonaId('Athena Prime!')).toBe('athena-prime');
    expect(slugifyPersonaId('  F.R.I.D.A.Y.  ')).toBe('f-r-i-d-a-y');
  });

  it('renders dialog controls for name, hologram geometry, voice, and test voice', () => {
    const html = renderToStaticMarkup(
      <PersonaStudioModal
        initial={{ name: 'Athena', accent_hex: '#00d2ff', custom: true }}
        onClose={vi.fn()}
      />,
    );
    expect(html).toContain('Custom Persona Studio');
    expect(html).toContain('Athena');
    expect(html).toContain('Female Hologram');
    expect(html).toContain('Test Voice');
    expect(html).toContain('Save Persona');
    expect(html).toContain('Delete');
  });
});
