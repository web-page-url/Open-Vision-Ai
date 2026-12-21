import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CouncilStage, type CouncilMember } from './CouncilStage';

const MEMBERS: CouncilMember[] = [
  {
    id: 'ultron',
    name: 'Ultron',
    spaced_name: 'U L T R O N',
    accent: '#ff2a1f',
    role_badge: 'Tactical',
    tagline: 'Tactical AI',
  },
  {
    id: 'jarvis',
    name: 'J.A.R.V.I.S.',
    spaced_name: 'J . A . R . V . I . S',
    accent: '#ffc247',
    role_badge: 'Butler',
    tagline: 'British Butler',
  },
];

describe('CouncilStage', () => {
  it('renders live 5-bar equalizer for active speaker and streaming caret', () => {
    const html = renderToStaticMarkup(
      <CouncilStage
        topic="Architecture"
        members={MEMBERS}
        texts={{ ultron: 'Keep it lean.', jarvis: 'Consider safety, sir.' }}
        activeSpeakerId="jarvis"
        streamingSpeakerId="jarvis"
        phase="speaking"
        levelRef={{ current: 0.65 }}
        onClose={() => undefined}
      />,
    );

    expect(html).toContain('Architecture');
    expect(html).toContain('jv-council-eq');
    const eqInner = html.match(/<span class="jv-council-eq"[^>]*>((?:<span><\/span>)+)<\/span>/)?.[1] ?? '';
    expect(eqInner.match(/<span><\/span>/g)?.length).toBe(5);
    expect(html).toContain('jv-council-caret');
  });
});
