import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HealthCenterDrawer } from './HealthCenterDrawer';

describe('HealthCenterDrawer', () => {
  it('renders accessible dialog shell and loading state', () => {
    const html = renderToStaticMarkup(<HealthCenterDrawer onClose={vi.fn()} />);
    expect(html).toContain('Health &amp; Control Center');
    expect(html).toContain('Checking local subsystems');
  });
});
