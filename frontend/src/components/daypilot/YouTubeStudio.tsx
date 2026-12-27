import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckSquare,
  Clapperboard,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  daypilotApi,
  DayPilotApiError,
  type Channel,
  type VideoProject,
  type VideoStage,
} from '../../lib/daypilotApi';
import { YouTubeAiPipelineCard } from './YouTubeAiPipelineCard';

const STAGES: Array<{ key: VideoStage; label: string }> = [
  { key: 'idea', label: '1. Idea & Validate' },
  { key: 'research', label: '2. Research & Outline' },
  { key: 'script', label: '3. Script / Storyboard' },
  { key: 'record', label: '4. Record / Visuals' },
  { key: 'edit', label: '5. Time-Boxed Edit' },
  { key: 'qa', label: '6. QA & Thumbnail' },
  { key: 'published', label: '7. Published' },
];

const ACTIVE_STAGES = new Set<VideoStage>(['research', 'script', 'record', 'edit', 'qa']);

interface YouTubeStudioProps {
  onPushedToToday: () => void;
}

export function YouTubeStudio({ onPushedToToday }: YouTubeStudioProps) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'pipeline' | 'calendar'>('pipeline');
  const [wipConfirm, setWipConfirm] = useState<{
    message: string;
    onOverride: () => Promise<void>;
  } | null>(null);

  // New idea / video form
  const [title, setTitle] = useState('');
  const [channelId, setChannelId] = useState('ch_ai_tech');
  const [format, setFormat] = useState<'short' | 'long'>('short');
  const [effort, setEffort] = useState(2);
  const [impact, setImpact] = useState(5);
  const [stage, setStage] = useState<VideoStage>('idea');
  const [sourceUrl, setSourceUrl] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await daypilotApi.getYoutube();
      setChannels(res.channels);
      setProjects(res.projects);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load YouTube Studio');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createVideoNow = async (forceWip: boolean) => {
    await daypilotApi.createVideo({
      channel_id: channelId,
      title: title.trim(),
      format,
      stage,
      effort,
      impact,
      source_url: sourceUrl.trim(),
      force_wip: forceWip,
    });
    setTitle('');
    setSourceUrl('');
    setWipConfirm(null);
    toast.success('Video added to studio pipeline');
    await load();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await createVideoNow(false);
    } catch (err) {
      if (err instanceof DayPilotApiError && err.status === 409) {
        setWipConfirm({
          message: err.message,
          onOverride: async () => {
            try {
              await createVideoNow(true);
            } catch (e2) {
              toast.error(e2 instanceof Error ? e2.message : 'Override failed');
            }
          },
        });
      } else {
        toast.error(err instanceof Error ? err.message : 'Create failed');
      }
    }
  };

  const handleMoveStage = async (proj: VideoProject, nextStage: VideoStage, forceWip = false) => {
    try {
      await daypilotApi.updateVideo(proj.id, { stage: nextStage, force_wip: forceWip });
      setWipConfirm(null);
      toast.success(`Moved to ${STAGES.find((s) => s.key === nextStage)?.label ?? nextStage}`);
      await load();
    } catch (err) {
      if (err instanceof DayPilotApiError && err.status === 409) {
        setWipConfirm({
          message: err.message,
          onOverride: async () => {
            await handleMoveStage(proj, nextStage, true);
          },
        });
      } else {
        toast.error(err instanceof Error ? err.message : 'Stage update blocked');
      }
    }
  };

  const handleDelete = async (projectId: string) => {
    try {
      await daypilotApi.deleteVideo(projectId);
      toast.info('Project deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  const handlePushMicroStep = async (projectId: string) => {
    try {
      const res = await daypilotApi.pushVideoStep(projectId);
      toast.success(`Sent to Today: ${res.task.title}`);
      onPushedToToday();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Push failed');
    }
  };

  const channelById = new Map(channels.map((c) => [c.id, c]));
  const filteredProjects =
    selectedChannel === 'all'
      ? projects
      : projects.filter((p) => p.channel_id === selectedChannel);

  return (
    <div className="space-y-4">
      <YouTubeAiPipelineCard onApplied={() => { void load(); onPushedToToday(); }} />

      {/* Channel Switcher + WIP Meters */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {channels.map((ch) => {
          const activeCount = projects.filter(
            (p) => p.channel_id === ch.id && ACTIVE_STAGES.has(p.stage),
          ).length;
          const atLimit = activeCount >= ch.wip_limit;
          return (
            <div
              key={ch.id}
              onClick={() => setSelectedChannel(selectedChannel === ch.id ? 'all' : ch.id)}
              className="rounded-xl p-4 cursor-pointer transition-colors space-y-1.5"
              style={{
                background: 'var(--color-bg-secondary)',
                border:
                  selectedChannel === ch.id
                    ? '1px solid var(--color-accent)'
                    : '1px solid var(--color-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clapperboard size={15} style={{ color: 'var(--color-accent)' }} />
                  <span className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                    {ch.name}
                  </span>
                </div>
                <span
                  className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                  style={{
                    background: atLimit ? 'rgba(245,158,11,0.16)' : 'rgba(16,185,129,0.14)',
                    color: atLimit ? '#f59e0b' : '#10b981',
                  }}
                >
                  WIP {activeCount}/{ch.wip_limit}
                </span>
              </div>
              <p className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                {ch.description}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                <span>Target: {ch.weekly_short_target} Shorts/wk + {ch.biweekly_long_target} long/2wk</span>
                {ch.enforce_text_free_visuals && (
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <ShieldCheck size={12} /> Text-Free Visual QA Enforced
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Inline WIP Override Banner */}
      {wipConfirm && (
        <div
          className="rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)' }}
        >
          <span style={{ color: '#f59e0b' }}>{wipConfirm.message}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void wipConfirm.onOverride()}
              className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
              style={{ background: '#f59e0b', color: '#000' }}
            >
              Override WIP Anyway
            </button>
            <button
              type="button"
              onClick={() => setWipConfirm(null)}
              className="px-2 py-1 rounded text-[11px] cursor-pointer"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* View Toggle: Pipeline vs Combined Publish Calendar */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--color-text-secondary)' }}>
          {selectedChannel === 'all' ? 'All Channels' : channelById.get(selectedChannel)?.name} · {filteredProjects.length} project(s)
        </span>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('pipeline')}
            className="px-2.5 py-1 rounded-lg text-xs cursor-pointer"
            style={{
              background: viewMode === 'pipeline' ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
              color: viewMode === 'pipeline' ? '#fff' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            7-Stage Pipeline
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs cursor-pointer"
            style={{
              background: viewMode === 'calendar' ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
              color: viewMode === 'calendar' ? '#fff' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            <Calendar size={12} /> Publish Calendar
          </button>
        </div>
      </div>

      {/* Add to Idea Vault / Pipeline */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-2"
        style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New video idea or episode title..."
          className="md:col-span-3 px-3 py-1.5 rounded-lg text-xs outline-none"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
        />
        <input
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          placeholder="Source URL (optional)"
          className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs outline-none"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
        />
        <select
          value={channelId}
          onChange={(e) => setChannelId(e.target.value)}
          className="md:col-span-2 px-2 py-1.5 rounded-lg text-xs"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
        >
          {channels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.slug === 'ai_tech' ? 'Channel A (AI)' : 'Channel B (Ent)'}
            </option>
          ))}
        </select>
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as 'short' | 'long')}
          className="md:col-span-1 px-2 py-1.5 rounded-lg text-xs"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
        >
          <option value="short">Short</option>
          <option value="long">Long</option>
        </select>
        <select
          value={stage}
          onChange={(e) => setStage(e.target.value as VideoStage)}
          className="md:col-span-2 px-2 py-1.5 rounded-lg text-xs"
          style={{ background: 'var(--color-bg)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
        >
          {STAGES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <div className="md:col-span-1 flex items-center gap-1 text-[10px]" style={{ color: 'var(--color-text-secondary)' }}>
          <span>E{effort}/I{impact}</span>
          <input type="range" min={1} max={5} value={impact} onChange={(e) => setImpact(Number(e.target.value))} className="w-10" title="Impact" />
        </div>
        <button
          type="submit"
          className="md:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          style={{ background: 'var(--color-accent)', color: '#fff' }}
        >
          <Plus size={13} /> Add
        </button>
      </form>

      {/* Combined Publish Calendar View */}
      {viewMode === 'calendar' ? (
        <div
          className="rounded-xl p-4 space-y-2"
          style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Combined Publish Calendar (Channel A & Channel B)
          </h3>
          {filteredProjects
            .slice()
            .sort((a, b) => (a.target_publish_date || '9999').localeCompare(b.target_publish_date || '9999'))
            .map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px]" style={{ color: 'var(--color-accent)' }}>
                    {p.target_publish_date || 'Unscheduled'}
                  </span>
                  <span className="font-medium" style={{ color: 'var(--color-text)' }}>{p.title}</span>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                  {channelById.get(p.channel_id)?.slug === 'ai_tech' ? 'Channel A' : 'Channel B'} · {p.stage}
                </span>
              </div>
            ))}
        </div>
      ) : (
      /* 7-Stage Pipeline Board */
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
        {filteredProjects.map((proj) => {
          const ch = channelById.get(proj.channel_id);
          const stageIdx = STAGES.findIndex((s) => s.key === proj.stage);
          const nextStage = stageIdx >= 0 && stageIdx < STAGES.length - 1 ? STAGES[stageIdx + 1] : null;
          return (
            <div
              key={proj.id}
              className="rounded-xl p-4 space-y-2.5 flex flex-col justify-between"
              style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-medium uppercase"
                    style={{
                      background: ch?.slug === 'ai_tech' ? 'rgba(56,189,248,0.16)' : 'rgba(236,72,153,0.16)',
                      color: ch?.slug === 'ai_tech' ? '#38bdf8' : '#f472b6',
                    }}
                  >
                    {ch?.slug === 'ai_tech' ? 'Channel A · AI' : 'Channel B · Ent'} · {proj.format}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
                      E{proj.effort}/I{proj.impact}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDelete(proj.id)}
                      className="p-1 rounded cursor-pointer opacity-60 hover:opacity-100"
                      style={{ color: 'var(--color-text-secondary)' }}
                      title="Delete project"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                  {proj.title}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={proj.stage}
                    onChange={(e) => void handleMoveStage(proj, e.target.value as VideoStage)}
                    className="px-2 py-1 rounded text-[11px]"
                    style={{ background: 'var(--color-bg)', color: 'var(--color-accent)', border: '1px solid var(--color-border)' }}
                  >
                    {STAGES.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={proj.target_publish_date ?? ''}
                    onChange={async (e) => {
                      await daypilotApi.updateVideo(proj.id, {
                        target_publish_date: e.target.value || null,
                      });
                      await load();
                    }}
                    className="px-2 py-0.5 rounded text-[11px]"
                    style={{ background: 'var(--color-bg)', color: 'var(--color-text-secondary)', border: '1px solid var(--color-border)' }}
                    title="Target publish date"
                  />
                </div>

                <label className="flex items-center gap-1.5 text-[11px] cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={proj.validated}
                    onChange={async (e) => {
                      await daypilotApi.updateVideo(proj.id, { validated: e.target.checked });
                      await load();
                    }}
                  />
                  <span>Idea Validated</span>
                  {proj.source_url && (
                    <a
                      href={proj.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto underline truncate max-w-[140px]"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      Source
                    </a>
                  )}
                </label>

                {/* Channel B Text-Free Visual Verification & Asset License QA */}
                {ch?.enforce_text_free_visuals && (
                  <div
                    className="p-2.5 rounded-lg space-y-1.5 text-[11px]"
                    style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}
                  >
                    <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--color-text)' }}>
                      <input
                        type="checkbox"
                        checked={proj.text_free_verified}
                        onChange={async (e) => {
                          await daypilotApi.updateVideo(proj.id, { text_free_verified: e.target.checked });
                          await load();
                        }}
                      />
                      <CheckSquare size={12} className="text-amber-400" />
                      <span>Text-Free Visuals Verified (0 captions/logos/watermarks)</span>
                    </label>
                    <input
                      defaultValue={proj.asset_license_notes}
                      onBlur={async (e) => {
                        if (e.target.value !== proj.asset_license_notes) {
                          await daypilotApi.updateVideo(proj.id, { asset_license_notes: e.target.value });
                          await load();
                        }
                      }}
                      placeholder="Asset license / SFX attribution notes..."
                      className="w-full px-2 py-1 rounded text-[11px] outline-none"
                      style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => void handlePushMicroStep(proj.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text)' }}
                  >
                    <Send size={11} /> Send Micro-Step to Today
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const targetDate = proj.target_publish_date || new Date().toISOString().slice(0, 10);
                      const prefix = ch?.slug === 'ai_tech' ? '[AI YT]' : '[Ent YT]';
                      try {
                        const cal = await daypilotApi.getCalendar(targetDate, targetDate);
                        const slot = cal.days[0]?.free_slots?.find((s) => s.end_min - s.start_min >= 45);
                        const startMin = slot ? slot.start_min : 18 * 60 + 45;
                        const endMin = startMin + 45;
                        await daypilotApi.createBlock({
                          local_date: targetDate,
                          start_min: startMin,
                          end_min: endMin,
                          category: 'youtube',
                          title: `${prefix} ${proj.title}`,
                        });
                        toast.success(`Scheduled on Calendar (${targetDate})`);
                        onPushedToToday();
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Could not schedule block');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'rgba(236,72,153,0.14)', color: '#f472b6' }}
                  >
                    <Calendar size={11} /> Schedule on Calendar
                  </button>
                </div>
                {nextStage && (
                  <button
                    onClick={() => void handleMoveStage(proj, nextStage.key)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--color-accent)', color: '#fff' }}
                  >
                    Next <ArrowRight size={11} />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {filteredProjects.length === 0 && (
          <div
            className="col-span-full rounded-xl p-6 text-xs flex items-center gap-2"
            style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-secondary)' }}
          >
            <AlertTriangle size={14} /> No video projects in this view yet. Add one above!
          </div>
        )}
      </div>
      )}
    </div>
  );
}
