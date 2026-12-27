import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { GlobalAiCopilot, getScreenContext } from '../GlobalAiCopilot';
import { useCopilotStore } from '../../lib/copilotStore';
import { parseCopilotFrame } from '../../lib/copilotStream';

describe('GlobalAiCopilot', () => {
  beforeEach(() => {
    useCopilotStore.setState({
      open: false,
      pinned: false,
      voiceReplyEnabled: false,
      activePersona: 'E.D.I.T.H.',
      streaming: false,
      listening: false,
      speaking: false,
      messages: [],
    });
  });

  it('renders the right-edge AI toggle button when closed', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/daypilot']}>
        <GlobalAiCopilot />
      </MemoryRouter>,
    );
    expect(html).toContain('Open AI Copilot (Ctrl+.)');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
  });

  it('renders the open copilot drawer with DayPilot route chips and inline action card', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/daypilot']}>
        <GlobalAiCopilot
          ssrSnapshot={{
            open: true,
            activePersona: 'E.D.I.T.H.',
            messages: [
              {
                id: 'u1',
                role: 'user',
                text: 'Add gym 6 to 7 PM in my calendar',
                timestamp: 1000,
              },
              {
                id: 'a1',
                role: 'assistant',
                text: 'I drafted Gym from 18:00 to 19:00. Want me to add it?',
                timestamp: 1001,
                personaName: 'E.D.I.T.H.',
                tools: [{ name: 'daypilot_add_item', label: 'Drafting DayPilot item', done: true }],
                actions: [
                  {
                    id: 'card1',
                    action_id: 'act_123',
                    action_type: 'create_block',
                    title: 'Gym (18:00–19:00)',
                    summary: 'Add Gym to today calendar',
                    status: 'pending',
                  },
                ],
              },
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('E.D.I.T.H. Copilot');
    expect(html).toContain('DayPilot');
    expect(html).toContain('Today&#x27;s to-do');
    expect(html).toContain('Gym (18:00–19:00)');
    expect(html).toContain('Apply');
    expect(html).toContain('Dismiss');
  });

  it('marks latest pending action applied via voice confirmation helper', () => {
    useCopilotStore.setState({
      open: true,
      messages: [
        {
          id: 'a1',
          role: 'assistant',
          text: 'Ready to add Gym?',
          timestamp: 1001,
          actions: [
            {
              id: 'c1',
              action_id: 'act_voice_1',
              action_type: 'create_block',
              title: 'Gym',
              summary: 'Gym 18:00–19:00',
              status: 'pending',
            },
          ],
        },
      ],
    });

    const flipped = useCopilotStore.getState().markLatestPendingActionApplied();
    expect(flipped).toBe(true);
    expect(useCopilotStore.getState().messages[0].actions?.[0].status).toBe('applied');
  });

  it('parses stream control frames cleanly', () => {
    const toolEv = parseCopilotFrame('{"type":"tool","name":"daypilot_schedule"}');
    expect(toolEv).toEqual({ type: 'tool', name: 'daypilot_schedule', label: 'Checking calendar' });

    const personaEv = parseCopilotFrame('{"type":"persona","name":"J.A.R.V.I.S."}');
    expect(personaEv).toEqual({ type: 'persona', name: 'J.A.R.V.I.S.', id: undefined });

    const actionEv = parseCopilotFrame(
      '{"type":"daypilot_action","action_id":"a99","action_type":"propose_day_plan","title":"Best Day Plan"}',
    );
    expect(actionEv?.type).toBe('daypilot_action');
    if (actionEv?.type === 'daypilot_action') {
      expect(actionEv.card.action_id).toBe('a99');
      expect(actionEv.card.action_type).toBe('propose_day_plan');
      expect(actionEv.card.title).toBe('Best Day Plan');
    }

    expect(parseCopilotFrame('not-json')).toBeNull();
  });

  it('returns route-aware screen context', () => {
    expect(getScreenContext('/daypilot').screen).toBe('DayPilot');
    expect(getScreenContext('/settings').screen).toBe('Settings');
    expect(getScreenContext('/').screen).toBe('Chat');
  });

  it('renders the floating mini voice pill with inline action buttons when collapsed and Live Voice is active', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/dashboard']}>
        <GlobalAiCopilot
          ssrSnapshot={{
            open: false,
            liveVoiceEnabled: true,
            liveVoicePaused: false,
            activePersona: 'E.D.I.T.H.',
            messages: [
              {
                id: 'a2',
                role: 'assistant',
                text: 'Ready to add Gym?',
                timestamp: 1002,
                actions: [
                  {
                    id: 'pill_card',
                    action_id: 'act_pill_1',
                    action_type: 'create_block',
                    title: 'Gym (18:00–19:00)',
                    summary: 'Gym block',
                    status: 'pending',
                  },
                ],
              },
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(html).toContain('aria-label="Live Voice Copilot"');
    expect(html).toContain('Gym (18:00–19:00)');
    expect(html).toContain('Apply');
    expect(html).toContain('Dismiss');
    expect(html).toContain('End Live Voice');
  });
});
