import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

export type PaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  badge?: string;
  color?: string;
  keywords?: string;
  onSelect: () => void;
};

type Props = {
  items: PaletteItem[];
  onClose: () => void;
};

export function filterPaletteItems(items: PaletteItem[], query: string): PaletteItem[] {
  const norm = (s: string) => s.toLowerCase().replace(/\./g, '');
  const q = norm(query).trim();
  if (!q) return items;
  return items.filter((item) => {
    const hay = norm(`${item.label} ${item.hint ?? ''} ${item.group} ${item.keywords ?? ''}`);
    return q.split(/\s+/).every((part) => hay.includes(part));
  });
}

export function HudCommandPalette({ items, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterPaletteItems(items, query), [items, query]);
  const clampedActive = filtered.length ? Math.min(active, filtered.length - 1) : 0;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length) setActive((i) => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length) setActive((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(filtered[clampedActive]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="jv-scrim" onClick={onClose}>
      <div
        className="jv-panel jv-cmd"
        role="dialog"
        aria-modal="true"
        aria-label="HUD command palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="jv-cmd-head">
          <Search size={16} aria-hidden />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Jump to a persona, Council, Pilot, Vision, or Free VRAM…"
            aria-label="Search commands"
          />
          <kbd className="jv-kbd">Esc</kbd>
          <button type="button" className="jv-icon" onClick={onClose} aria-label="Close command palette">
            <X size={16} />
          </button>
        </div>
        <ul className="jv-cmd-list" role="listbox" aria-label="Commands">
          {filtered.map((item, idx) => (
            <li key={item.id} role="option" aria-selected={idx === clampedActive}>
              <button
                type="button"
                className={`jv-cmd-item ${idx === clampedActive ? 'on' : ''}`}
                onMouseEnter={() => setActive(idx)}
                onClick={() => run(item)}
              >
                <span className="jv-cmd-left">
                  {item.color && <span className="jv-cmd-dot" style={{ background: item.color, boxShadow: `0 0 8px ${item.color}` }} />}
                  <span className="jv-cmd-text">
                    <strong>{item.label}</strong>
                    {item.hint && <small>{item.hint}</small>}
                  </span>
                </span>
                <span className="jv-cmd-right">
                  {item.badge && <span className="jv-cmd-badge">{item.badge}</span>}
                  <span className="jv-cmd-group">{item.group}</span>
                </span>
              </button>
            </li>
          ))}
          {!filtered.length && <li className="jv-cmd-empty">No matching commands.</li>}
        </ul>
      </div>
    </div>
  );
}
