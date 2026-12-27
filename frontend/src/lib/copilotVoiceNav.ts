export type VoiceCommand =
  | { type: 'navigate'; path: string; label: string }
  | { type: 'drawer'; action: 'open' | 'close' | 'pin' | 'unpin' }
  | { type: 'live_voice'; action: 'stop' | 'mute' | 'resume' };

interface RouteAlias {
  path: string;
  label: string;
  patterns: RegExp[];
}

const ROUTE_ALIASES: RouteAlias[] = [
  {
    path: '/daypilot/calendar',
    label: 'Calendar',
    patterns: [/^(?:my\s+)?calendar(?:\s+page|\s+view|\s+tab)?$/i, /^daypilot\s+calendar$/i],
  },
  {
    path: '/daypilot/youtube',
    label: 'YouTube Studio',
    patterns: [/^(?:my\s+)?youtube(?:\s+studio)?$/i, /^creator\s+studio$/i],
  },
  {
    path: '/daypilot/goals',
    label: 'Goals & Commitments',
    patterns: [/^(?:my\s+)?goals(?:\s+(?:and|&)\s+commitments)?$/i, /^(?:my\s+)?commitments$/i],
  },
  {
    path: '/daypilot/insights',
    label: 'Insights',
    patterns: [/^(?:daypilot\s+)?insights$/i, /^analytics$/i],
  },
  {
    path: '/daypilot/settings',
    label: 'DayPilot Settings',
    patterns: [/^daypilot\s+settings$/i],
  },
  {
    path: '/daypilot',
    label: 'Today Cockpit',
    patterns: [/^daypilot$/i, /^today(?:'s)?\s+cockpit$/i, /^cockpit$/i, /^planner$/i],
  },
  {
    path: '/dashboard',
    label: 'Dashboard',
    patterns: [/^(?:the\s+)?dashboard$/i, /^overview$/i],
  },
  {
    path: '/data-sources',
    label: 'Data Sources',
    patterns: [/^data\s+sources?$/i, /^connectors?$/i],
  },
  {
    path: '/agents',
    label: 'Agents',
    patterns: [/^(?:my\s+)?agents?$/i],
  },
  {
    path: '/logs',
    label: 'Logs',
    patterns: [/^(?:system\s+)?logs?$/i],
  },
  {
    path: '/settings',
    label: 'Settings',
    patterns: [/^(?:app\s+)?settings$/i, /^preferences$/i],
  },
  {
    path: '/get-started',
    label: 'Get Started',
    patterns: [/^get\s+started$/i, /^onboarding$/i],
  },
  {
    path: '/ultron',
    label: 'Voice HUD',
    patterns: [/^(?:full(?:-|\s+)?screen\s+)?voice\s+(?:hud|mode)$/i, /^ultron\s+hud$/i],
  },
  {
    path: '/',
    label: 'Chat',
    patterns: [/^(?:main\s+)?chat(?:\s+page)?$/i, /^home$/i],
  },
];

const NAV_PREFIX_RE =
  /^(?:hey\s+(?:ultron|edith|jarvis|friday)[,\s]+)?(?:please\s+|can\s+you\s+)?(?:open|go\s+to|switch\s+to|navigate\s+to|take\s+me\s+to|show\s+me)\s+(?:the\s+)?(.+?)(?:\s+please)?[.!?]*$/i;

const STOP_LIVE_RE =
  /^(?:please\s+)?(?:stop|end|exit|turn\s+off|disable|close)\s+(?:live\s+voice|hands[- ]?free(?:\s+mode)?|voice\s+mode|listening)[.!?]*$/i;

const MUTE_LIVE_RE =
  /^(?:please\s+)?(?:mute|pause\s+listening|be\s+quiet|silence|stop\s+listening)[.!?]*$/i;

const OPEN_DRAWER_RE =
  /^(?:please\s+)?(?:open|show|expand)\s+(?:the\s+)?(?:ai\s+)?(?:copilot|drawer|side\s*panel|assistant)[.!?]*$/i;

const CLOSE_DRAWER_RE =
  /^(?:please\s+)?(?:close|hide|minimize|collapse)\s+(?:the\s+)?(?:ai\s+)?(?:copilot|drawer|side\s*panel)[.!?]*$/i;

const PIN_DRAWER_RE = /^(?:please\s+)?(?:pin|dock)\s+(?:the\s+)?(?:copilot|drawer)[.!?]*$/i;
const UNPIN_DRAWER_RE = /^(?:please\s+)?(?:unpin|undock)\s+(?:the\s+)?(?:copilot|drawer)[.!?]*$/i;

/**
 * Match explicit cross-page navigation or copilot control commands.
 * Strictly anchored so normal questions ("What is in my calendar?",
 * "Add gym to my calendar", "Prepare my best day") always return null.
 */
export function matchVoiceCommand(raw: string): VoiceCommand | null {
  const text = raw.trim();
  if (!text || text.length > 90) return null;

  if (STOP_LIVE_RE.test(text)) {
    return { type: 'live_voice', action: 'stop' };
  }
  if (MUTE_LIVE_RE.test(text)) {
    return { type: 'live_voice', action: 'mute' };
  }
  if (OPEN_DRAWER_RE.test(text)) {
    return { type: 'drawer', action: 'open' };
  }
  if (CLOSE_DRAWER_RE.test(text)) {
    return { type: 'drawer', action: 'close' };
  }
  if (PIN_DRAWER_RE.test(text)) {
    return { type: 'drawer', action: 'pin' };
  }
  if (UNPIN_DRAWER_RE.test(text)) {
    return { type: 'drawer', action: 'unpin' };
  }

  const navMatch = text.match(NAV_PREFIX_RE);
  if (!navMatch) return null;

  const target = navMatch[1].trim();
  for (const alias of ROUTE_ALIASES) {
    if (alias.patterns.some((re) => re.test(target))) {
      return { type: 'navigate', path: alias.path, label: alias.label };
    }
  }

  return null;
}
