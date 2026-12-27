import { describe, expect, it, vi } from 'vitest';
import {
  computeLiveFocusSeconds,
  daypilotApi,
  formatMinHHMM,
  formatSecMMSS,
  parseHHMM,
  type FocusSession,
} from '../daypilotApi';

describe('daypilotApi pure helpers', () => {
  it('computes timestamp-derived running and paused focus seconds accurately', () => {
    const startMs = Date.parse('2026-12-21T10:00:00.000Z');
    const running: FocusSession = {
      id: 'foc_1',
      task_id: null,
      label: 'AI Short Script',
      started_at_utc: '2026-12-21T10:00:00.000Z',
      paused_at_utc: null,
      paused_accumulated_sec: 60,
      target_sec: 1500,
      status: 'running',
      elapsed_sec: 0,
      remaining_sec: 1500,
    };
    const res = computeLiveFocusSeconds(running, startMs + 360 * 1000);
    expect(res.elapsedSec).toBe(300);
    expect(res.remainingSec).toBe(1200);

    const paused: FocusSession = {
      ...running,
      status: 'paused',
      paused_at_utc: '2026-12-21T10:06:00.000Z',
    };
    // Even 10 minutes later, paused timer does not advance
    const resPaused = computeLiveFocusSeconds(paused, startMs + 960 * 1000);
    expect(resPaused.elapsedSec).toBe(300);
    expect(resPaused.remainingSec).toBe(1200);
  });

  it('formats and parses seconds and HH:MM minutes cleanly', () => {
    expect(formatSecMMSS(125)).toBe('02:05');
    expect(formatSecMMSS(0)).toBe('00:00');
    expect(formatMinHHMM(375)).toBe('06:15');
    expect(formatMinHHMM(1350)).toBe('22:30');
    expect(parseHHMM('06:15')).toBe(375);
    expect(parseHHMM('22:30')).toBe(1350);
  });

  it('downloadIcs sends authHeaders via fetch and defaults include_office=false', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
    });
    vi.stubGlobal('fetch', fetchMock);
    const createUrl = vi.fn(() => 'blob:mock');
    const revokeUrl = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const clickMock = vi.fn();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({ href: '', download: '', click: clickMock })),
    });

    await daypilotApi.downloadIcs('2026-12-21', '2026-12-27');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).toContain('/v1/daypilot/calendar/export.ics');
    expect(String(calledUrl)).toContain('include_office=false');
    expect(calledInit).toHaveProperty('headers');
    expect(clickMock).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });
});
