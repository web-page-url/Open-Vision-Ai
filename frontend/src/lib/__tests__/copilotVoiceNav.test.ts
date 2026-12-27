import { describe, it, expect } from 'vitest';
import { matchVoiceCommand } from '../copilotVoiceNav';

describe('matchVoiceCommand', () => {
  it('matches explicit cross-page navigation commands', () => {
    expect(matchVoiceCommand('Open my calendar')).toEqual({
      type: 'navigate',
      path: '/daypilot/calendar',
      label: 'Calendar',
    });
    expect(matchVoiceCommand('Go to YouTube Studio')).toEqual({
      type: 'navigate',
      path: '/daypilot/youtube',
      label: 'YouTube Studio',
    });
    expect(matchVoiceCommand('Switch to goals')).toEqual({
      type: 'navigate',
      path: '/daypilot/goals',
      label: 'Goals & Commitments',
    });
    expect(matchVoiceCommand('Open Today Cockpit')).toEqual({
      type: 'navigate',
      path: '/daypilot',
      label: 'Today Cockpit',
    });
    expect(matchVoiceCommand('Take me to dashboard')).toEqual({
      type: 'navigate',
      path: '/dashboard',
      label: 'Dashboard',
    });
    expect(matchVoiceCommand('Open settings please')).toEqual({
      type: 'navigate',
      path: '/settings',
      label: 'Settings',
    });
    expect(matchVoiceCommand('Open DayPilot settings')).toEqual({
      type: 'navigate',
      path: '/daypilot/settings',
      label: 'DayPilot Settings',
    });
    expect(matchVoiceCommand('Open voice HUD')).toEqual({
      type: 'navigate',
      path: '/ultron',
      label: 'Voice HUD',
    });
  });

  it('matches drawer and live voice control commands', () => {
    expect(matchVoiceCommand('close drawer')).toEqual({ type: 'drawer', action: 'close' });
    expect(matchVoiceCommand('open copilot')).toEqual({ type: 'drawer', action: 'open' });
    expect(matchVoiceCommand('pin drawer')).toEqual({ type: 'drawer', action: 'pin' });
    expect(matchVoiceCommand('stop live voice')).toEqual({ type: 'live_voice', action: 'stop' });
    expect(matchVoiceCommand('mute')).toEqual({ type: 'live_voice', action: 'mute' });
  });

  it('never hijacks normal calendar, to-do, or planning queries', () => {
    expect(matchVoiceCommand('What is in my calendar today?')).toBeNull();
    expect(matchVoiceCommand("What is my today's to-do list?")).toBeNull();
    expect(matchVoiceCommand('Add gym from 6 to 7 PM to my calendar')).toBeNull();
    expect(matchVoiceCommand('Prepare my best day')).toBeNull();
    expect(matchVoiceCommand('Can you check my goals and schedule a sprint?')).toBeNull();
  });
});
