import { useEffect, useState } from 'react';
import { Calendar, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { daypilotApi } from '../../lib/daypilotApi';

export function ExternalSyncCard({ onSynced }: { onSynced?: () => void }) {
  const [feedUrl, setFeedUrl] = useState('');
  const [policy, setPolicy] = useState<'external_wins_meetings' | 'local_wins'>('external_wins_meetings');
  const [mappedCount, setMappedCount] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    daypilotApi
      .getExternalSyncStatus('google')
      .then((s) => {
        if (s.sync_token) setFeedUrl(s.sync_token);
        if (s.conflict_policy === 'local_wins') setPolicy('local_wins');
        setMappedCount(s.mapped_events);
        setLastSync(s.last_sync_utc);
      })
      .catch(() => {
        // ignore if offline
      });
  }, []);

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedUrl.trim()) return;
    setBusy(true);
    try {
      await daypilotApi.saveExternalIcsUrl({
        url: feedUrl.trim(),
        source: 'google',
        conflict_policy: policy,
      });
      const res = await daypilotApi.runExternalSync({
        source: 'google',
        url: feedUrl.trim(),
        conflict_policy: policy,
        include_office_outbound: false,
      });
      setMappedCount((c) => c + res.created);
      setLastSync(new Date().toISOString());
      toast.success(
        `Synced: +${res.created} created, ${res.updated} updated (${res.outbound_eligible_count} non-office blocks eligible for export)`,
      );
      window.dispatchEvent(new Event('daypilot:refresh'));
      onSynced?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Calendar sync failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-xl p-4 space-y-3"
      style={{
        background: 'var(--color-bg-secondary)',
        border: '1px solid var(--color-border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calendar size={15} style={{ color: 'var(--color-accent)' }} />
          <h3 className="text-sm font-semibold">Two-Way External Calendar Sync</h3>
        </div>
        <span
          className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium"
          style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981' }}
        >
          <ShieldCheck size={11} /> Career-Restricted Masked
        </span>
      </div>

      <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
        Paste your private Google / Outlook HTTPS <code>.ics</code> feed URL to import meetings as protected blocks so AI planning never double-books you. Office &amp; career-restricted blocks are never exported externally.
      </p>

      <form onSubmit={(e) => void handleSaveAndSync(e)} className="space-y-2.5">
        <input
          type="url"
          value={feedUrl}
          onChange={(e) => setFeedUrl(e.target.value)}
          placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
          className="w-full rounded-lg px-3 py-2 text-xs outline-none"
          style={{
            background: 'var(--color-bg-tertiary)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <select
            value={policy}
            onChange={(e) => setPolicy(e.target.value as 'external_wins_meetings' | 'local_wins')}
            className="rounded-lg px-2.5 py-1.5 text-xs"
            style={{
              background: 'var(--color-bg-tertiary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            <option value="external_wins_meetings">External Meetings Win (Protected)</option>
            <option value="local_wins">Local DayPilot Wins</option>
          </select>

          <button
            type="submit"
            disabled={busy || !feedUrl.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Save &amp; Sync Now
          </button>
        </div>
      </form>

      <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
        Mapped external events: <strong>{mappedCount}</strong>
        {lastSync ? ` · Last synced ${new Date(lastSync).toLocaleTimeString()}` : ''}
      </div>
    </div>
  );
}
