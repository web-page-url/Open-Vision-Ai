import { useCallback, useEffect, useState } from 'react';
import { Bell, Calendar, Database, Download, Lock, Mic, Palette, Plus, RefreshCw, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { LocalModelSelector } from '../LocalModelSelector';
import { ExternalSyncCard } from './ExternalSyncCard';
import { VoiceMacrosCard } from './VoiceMacrosCard';
import {
  daypilotApi,
  type AIMode,
  type BackupLog,
  type BlockCategory,
  type Channel,
  type DayPilotSettings as DPSettings,
  type ReminderJob,
  type SleepEvaluation,
  type TimetableTemplateBlock,
} from '../../lib/daypilotApi';

interface DayPilotSettingsProps {
  onChanged: () => void;
  onOpenVoiceSetup?: () => void;
}

export function DayPilotSettings({ onChanged, onOpenVoiceSetup }: DayPilotSettingsProps) {
  const [settings, setSettings] = useState<DPSettings | null>(null);
  const [sleep, setSleep] = useState<SleepEvaluation | null>(null);
  const [backups, setBackups] = useState<BackupLog[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [reminders, setReminders] = useState<ReminderJob[]>([]);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [blueprintTab, setBlueprintTab] = useState<'weekday' | 'weekend'>('weekday');

  const load = useCallback(async () => {
    try {
      const [sRes, bRes, yRes, rRes] = await Promise.all([
        daypilotApi.getSettings(),
        daypilotApi.getBackupLogs(),
        daypilotApi.getYoutube(),
        daypilotApi.getReminderHistory(),
      ]);
      setSettings(sRes.settings);
      setSleep(sRes.sleep);
      setBackups(bRes.backups);
      setChannels(yRes.channels);
      setReminders(rRes.reminders);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load settings');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!settings) return null;

  const savePatch = async (patch: Partial<DPSettings>) => {
    setBusy(true);
    try {
      const res = await daypilotApi.patchSettings(patch);
      setSettings(res.settings);
      setSleep(res.sleep);
      toast.success('Settings saved');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRunBackup = async () => {
    setBusy(true);
    try {
      const res = await daypilotApi.createBackup();
      toast.success(`Backup created (${res.backup.size_bytes} bytes, verified=${res.backup.verified})`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Backup failed');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyBackup = async () => {
    setBusy(true);
    try {
      const res = await daypilotApi.verifyBackup();
      toast.success(
        res.verified
          ? `Restore verified! Tasks: ${res.row_counts.dp_tasks ?? 0}, Videos: ${res.row_counts.dp_video_projects ?? 0}`
          : 'Backup verification reported an issue.',
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreLatest = async () => {
    setBusy(true);
    try {
      const res = await daypilotApi.restoreBackup();
      toast.success(`Restored backup (${res.row_counts.dp_tasks ?? 0} tasks).`);
      setConfirmRestore(false);
      await load();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (fmt: 'json' | 'markdown' | 'encrypted') => {
    try {
      const res = await daypilotApi.exportData(fmt, fmt === 'encrypted' ? passphrase : undefined);
      const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${res.filename}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed');
    }
  };

  return (
    <div className="space-y-4">
      <ExternalSyncCard onSynced={() => { void load(); onChanged(); }} />
      <VoiceMacrosCard />

      {/* Appearance & Themes */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
              <Palette size={15} style={{ color: 'var(--color-accent)' }} />
              Appearance & Themes
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
              Switch palettes across DayPilot and Ultron with instant preview and zero-flash persistence.
            </p>
          </div>
        </div>
        <ThemeSwitcher variant="grid" onSelect={() => toast.success('Theme updated')} />

        {/* Weekbook Personalization & Voice Setup */}
        <div
          className="mt-3 pt-3 flex flex-wrap items-end justify-between gap-3"
          style={{ borderTop: '1px solid var(--color-border)' }}
        >
          <div className="flex flex-wrap items-end gap-3 flex-1 min-w-[220px]">
            <label className="space-y-1 text-xs">
              <span style={{ color: 'var(--color-text-secondary)' }}>Greeting Name</span>
              <input
                type="text"
                maxLength={60}
                placeholder="e.g. Anubhav"
                value={settings.display_name ?? ''}
                onChange={(e) => setSettings({ ...settings, display_name: e.target.value })}
                onBlur={() => void savePatch({ display_name: settings.display_name ?? '' })}
                className="block w-44 px-2.5 py-1.5 rounded-lg text-xs"
                style={{
                  background: 'var(--color-bg)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-border)',
                }}
              />
            </label>

            <label className="inline-flex items-center gap-2 text-xs pb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.show_scenic_backdrop ?? true}
                onChange={(e) => {
                  const next = e.target.checked;
                  setSettings({ ...settings, show_scenic_backdrop: next });
                  void savePatch({ show_scenic_backdrop: next });
                }}
              />
              <span style={{ color: 'var(--color-text)' }}>
                Show Weekbook scenic hero backdrop
              </span>
            </label>
          </div>

          {onOpenVoiceSetup && (
            <button
              type="button"
              onClick={onOpenVoiceSetup}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                background: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <Mic size={13} /> Set up by voice
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Schedule, Sleep & AI Privacy */}
      <div className="xl:col-span-6 space-y-4">
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Sleep, Quiet Hours & Creator Ceiling ({settings.timezone})
          </h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>Bedtime</span>
              <input
                type="time"
                value={settings.bedtime_hhmm}
                onChange={(e) => setSettings({ ...settings, bedtime_hhmm: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>Wake Time</span>
              <input
                type="time"
                value={settings.wake_hhmm}
                onChange={(e) => setSettings({ ...settings, wake_hhmm: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>Quiet Hours Start</span>
              <input
                type="time"
                value={settings.quiet_start_hhmm}
                onChange={(e) => setSettings({ ...settings, quiet_start_hhmm: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>Quiet Hours End</span>
              <input
                type="time"
                value={settings.quiet_end_hhmm}
                onChange={(e) => setSettings({ ...settings, quiet_end_hhmm: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>
                Sleep Target (minutes, 450–480m)
              </span>
              <input
                type="number"
                min={360}
                max={600}
                value={settings.sleep_target_min}
                onChange={(e) => setSettings({ ...settings, sleep_target_min: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: 'var(--color-text-secondary)' }}>
                Creator Ceiling (min, ≤240m)
              </span>
              <input
                type="number"
                min={30}
                max={480}
                value={settings.creator_ceiling_min}
                onChange={(e) => setSettings({ ...settings, creator_ceiling_min: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
            </label>
          </div>
          {sleep && (
            <p className="text-[11px]" style={{ color: sleep.gentle_flag ? '#f59e0b' : '#10b981' }}>
              {sleep.note}
            </p>
          )}
          <button
            disabled={busy}
            onClick={() =>
              void savePatch({
                bedtime_hhmm: settings.bedtime_hhmm,
                wake_hhmm: settings.wake_hhmm,
                sleep_target_min: settings.sleep_target_min,
                quiet_start_hhmm: settings.quiet_start_hhmm,
                quiet_end_hhmm: settings.quiet_end_hhmm,
                creator_ceiling_min: settings.creator_ceiling_min,
              })
            }
            className="px-4 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{ background: 'var(--color-accent)', color: '#fff' }}
          >
            Save Schedule Settings
          </button>
        </div>

        {/* AI Privacy Mode */}
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-400" />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              AI Integration & Career Privacy Gate
            </h3>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'offline', label: 'Offline (Default)' },
                { id: 'local', label: 'Local Ollama' },
                { id: 'cloud', label: 'Cloud Opt-In' },
              ] as Array<{ id: AIMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => void savePatch({ ai_mode: m.id })}
                className="px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  background: settings.ai_mode === m.id ? 'var(--color-accent)' : 'var(--color-bg)',
                  color: settings.ai_mode === m.id ? '#fff' : 'var(--color-text-secondary)',
                  border: '1px solid var(--color-border)',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
            Hard Privacy Guarantee: <code>pillar == "office"</code> and <code>career_restricted</code> records are structurally stripped before any cloud LLM prompt or tool output.
          </p>
          <div className="pt-3 border-t" style={{ borderColor: 'var(--color-border)' }}>
            <LocalModelSelector
              variant="card"
              onStatusMessage={(msg, kind) => (kind === 'error' ? toast.error(msg) : toast.success(msg))}
            />
          </div>
          <div className="pt-2 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--color-border)' }}>
            <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              Coach chat retention: {settings.chat_retention_days} days
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await daypilotApi.clearCoachHistory();
                  toast.success('Coach chat history cleared.');
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Clear failed');
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
            >
              <Trash2 size={11} /> Clear Coach Chat
            </button>
          </div>
        </div>

        {/* Per-Channel WIP Limits */}
        {channels.length > 0 && (
          <div
            className="rounded-xl p-4 space-y-2.5"
            style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              YouTube Channel WIP Limits
            </h3>
            {channels.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)' }}
              >
                <span style={{ color: 'var(--color-text)' }}>{ch.name}</span>
                <label className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  WIP Cap:
                  <input
                    type="number"
                    min={1}
                    max={5}
                    defaultValue={ch.wip_limit}
                    onBlur={async (e) => {
                      const val = Math.max(1, Math.min(5, Number(e.target.value) || 2));
                      if (val !== ch.wip_limit) {
                        await daypilotApi.updateChannel(ch.id, { wip_limit: val });
                        toast.success(`Updated ${ch.name} WIP limit to ${val}`);
                        await load();
                      }
                    }}
                    className="w-14 px-2 py-0.5 rounded text-center"
                    style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                  />
                </label>
              </div>
            ))}
          </div>
        )}

        {/* Weekday & Weekend Blueprint Timetable Editor */}
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar size={15} style={{ color: 'var(--color-accent)' }} />
              <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Daily Blueprint Templates
              </h3>
            </div>
            <div className="flex gap-1">
              {(['weekday', 'weekend'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setBlueprintTab(tab)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer"
                  style={{
                    background: blueprintTab === tab ? 'var(--color-accent)' : 'var(--color-bg)',
                    color: blueprintTab === tab ? '#fff' : 'var(--color-text-secondary)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const list: TimetableTemplateBlock[] =
              blueprintTab === 'weekday' ? settings.timetable : (settings.weekend_timetable ?? []);
            const updateList = (next: TimetableTemplateBlock[]) => {
              if (blueprintTab === 'weekday') {
                setSettings({ ...settings, timetable: next });
              } else {
                setSettings({ ...settings, weekend_timetable: next });
              }
            };
            return (
              <div className="space-y-2">
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {list.map((slot, idx) => (
                    <div
                      key={`${blueprintTab}-${idx}`}
                      className="grid grid-cols-12 gap-1.5 items-center p-1.5 rounded-lg text-[11px]"
                      style={{ background: 'var(--color-bg)' }}
                    >
                      <input
                        type="time"
                        value={slot.start_hhmm}
                        onChange={(e) => {
                          const next = [...list];
                          next[idx] = { ...slot, start_hhmm: e.target.value };
                          updateList(next);
                        }}
                        className="col-span-2 px-1 py-1 rounded text-[11px]"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      />
                      <input
                        type="time"
                        value={slot.end_hhmm}
                        onChange={(e) => {
                          const next = [...list];
                          next[idx] = { ...slot, end_hhmm: e.target.value };
                          updateList(next);
                        }}
                        className="col-span-2 px-1 py-1 rounded text-[11px]"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      />
                      <input
                        type="text"
                        value={slot.title}
                        onChange={(e) => {
                          const next = [...list];
                          next[idx] = { ...slot, title: e.target.value };
                          updateList(next);
                        }}
                        className="col-span-4 px-1.5 py-1 rounded text-[11px]"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      />
                      <select
                        value={slot.category}
                        onChange={(e) => {
                          const next = [...list];
                          next[idx] = { ...slot, category: e.target.value as BlockCategory };
                          updateList(next);
                        }}
                        className="col-span-3 px-1 py-1 rounded text-[11px]"
                        style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                      >
                        <option value="office">office</option>
                        <option value="youtube">youtube</option>
                        <option value="life">life</option>
                        <option value="commitment">commitment</option>
                        <option value="anchor">anchor</option>
                        <option value="buffer">buffer</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => updateList(list.filter((_, i) => i !== idx))}
                        className="col-span-1 flex justify-center p-1 rounded cursor-pointer"
                        style={{ color: '#f87171' }}
                        title="Remove slot"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateList([
                        ...list,
                        { start_hhmm: '10:00', end_hhmm: '11:00', title: 'New Focus Block', category: 'youtube', protected: false },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                  >
                    <Plus size={12} /> Add Slot
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void savePatch(
                        blueprintTab === 'weekday'
                          ? { timetable: settings.timetable }
                          : { weekend_timetable: settings.weekend_timetable },
                      )
                    }
                    className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    Save {blueprintTab === 'weekday' ? 'Weekday' : 'Weekend'} Blueprint
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Right: Backups, Restore Verification, Exports & Demo Data */}
      <div className="xl:col-span-6 space-y-4">
        <div
          className="rounded-xl p-4 space-y-3"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <Database size={16} style={{ color: 'var(--color-accent)' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              Backups & 1-Click Restore Verification
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy}
              onClick={() => void handleRunBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--color-accent)', color: '#fff' }}
            >
              <RefreshCw size={13} /> Run SQLite Backup Now
            </button>
            <button
              disabled={busy}
              onClick={() => void handleVerifyBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
            >
              <ShieldCheck size={13} /> Verify Latest Restore
            </button>
            {backups.length > 0 && (
              <button
                disabled={busy}
                onClick={() => setConfirmRestore((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{ background: 'rgba(245,158,11,0.16)', color: '#f59e0b' }}
              >
                <RotateCcw size={13} /> Restore Latest
              </button>
            )}
          </div>
          {confirmRestore && (
            <div
              className="p-2.5 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)' }}
            >
              <span style={{ color: '#f59e0b' }}>Overwrite active DB with latest verified snapshot?</span>
              <div className="flex gap-1.5">
                <button
                  disabled={busy}
                  onClick={() => void handleRestoreLatest()}
                  className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                  style={{ background: '#f59e0b', color: '#000' }}
                >
                  Confirm Restore
                </button>
                <button
                  onClick={() => setConfirmRestore(false)}
                  className="px-2 py-1 rounded text-[11px] cursor-pointer"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {backups.length > 0 && (
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {backups.slice(0, 6).map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded text-[11px]"
                  style={{ background: 'var(--color-bg)', color: 'var(--color-text-secondary)' }}
                >
                  <span className="truncate">{b.created_at.slice(0, 19).replace('T', ' ')} UTC</span>
                  <span>
                    {(b.size_bytes / 1024).toFixed(1)} KB · {b.verified ? 'Verified' : 'Unverified'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Portable Exports */}
          <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--color-border)' }}>
            <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
              Portable Exports
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => void handleExport('json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              >
                <Download size={12} /> Export JSON
              </button>
              <button
                onClick={() => void handleExport('markdown')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              >
                <Download size={12} /> Export Markdown
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Passphrase (8+ chars) for AES-256-GCM export..."
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs outline-none"
                style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
              />
              <button
                disabled={passphrase.length < 8}
                onClick={() => void handleExport('encrypted')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
              >
                <Lock size={12} /> Encrypted
              </button>
            </div>
          </div>
        </div>

        {/* Reminder Delivery History */}
        <div
          className="rounded-xl p-4 space-y-2"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="flex items-center gap-2">
            <Bell size={15} style={{ color: 'var(--color-accent)' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              Reminder Delivery History
            </h3>
          </div>
          {reminders.length === 0 ? (
            <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              No reminders scheduled yet. Daily shutdown, evening review, and commitment reminders appear here.
            </p>
          ) : (
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {reminders.slice(0, 8).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-[11px]"
                  style={{ background: 'var(--color-bg)' }}
                >
                  <span className="truncate" style={{ color: 'var(--color-text)' }}>{r.title}</span>
                  <span className="shrink-0 capitalize" style={{ color: 'var(--color-text-secondary)' }}>
                    {r.status.replace('_', ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Demo Data Controls */}
        <div
          className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-2"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <div className="text-xs">
            <div className="font-semibold" style={{ color: 'var(--color-text)' }}>
              Removable Demo Data
            </div>
            <div style={{ color: 'var(--color-text-secondary)' }}>
              Demo items are tagged separately and never delete your real tasks.
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={async () => {
                await daypilotApi.toggleDemo(true);
                toast.success('Demo routine seeded');
                onChanged();
              }}
              className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
              style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
            >
              Seed Demo
            </button>
            <button
              onClick={async () => {
                await daypilotApi.toggleDemo(false);
                toast.success('Demo data removed cleanly');
                onChanged();
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
              style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171' }}
            >
              <Trash2 size={12} /> Clear Demo
            </button>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}
