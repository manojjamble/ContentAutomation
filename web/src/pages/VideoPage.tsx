import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { VIDEO_FORMATS, VIDEO_STATUSES, VIDEO_TYPES, type VideoDetail } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';
import { AssetsPanel } from '../components/AssetsPanel.tsx';
import { OutputPanel } from '../components/OutputPanel.tsx';
import { PublishPanel, QaPanel } from '../components/PublishPanels.tsx';
import { JobActions, JobLog, StatusBadge } from '../components/JobBits.tsx';
import { HUMAN_GATES, STATUS_LABEL } from '../components/PipelineBoard.tsx';
import { ScriptPanel } from '../components/ScriptPanel.tsx';
import { ScheduleControl } from '../components/ScheduleControl.tsx';
import { useJobStream } from '../hooks/useStreams.ts';

function Stepper({ video }: { video: VideoDetail }) {
  const current = VIDEO_STATUSES.indexOf(video.status);
  return (
    <ol className="flex gap-1 overflow-x-auto pb-1">
      {VIDEO_STATUSES.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={s} className="min-w-24 flex-1">
            <div
              className={`h-1.5 rounded-full ${state === 'done' ? 'bg-emerald-600' : state === 'current' ? (HUMAN_GATES.has(s) ? 'bg-amber-400' : 'bg-indigo-500') : 'bg-slate-800'}`}
            />
            <div className={`mt-1 text-[11px] ${state === 'current' ? 'font-semibold text-white' : state === 'done' ? 'text-slate-400' : 'text-slate-600'}`}>
              {STATUS_LABEL[s]}
              {HUMAN_GATES.has(s) && <span title="Human gate"> ✋</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ActionPanel({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState('');
  const { events, job: liveJob } = useJobStream(video.activeJob?.id);
  const run = useMutation({
    mutationFn: (phase: string) => api.videos.runPhase(video.id, phase, notes.trim() || undefined),
    onSuccess: () => {
      setNotes('');
      qc.invalidateQueries({ queryKey: ['video', video.id] });
    },
  });
  const job = liveJob ?? video.activeJob;
  const lastFailed = !job && video.jobs[0]?.status === 'failed' ? video.jobs[0] : null;
  const next = video.actions.filter((a) => a.kind === 'next');
  const reruns = video.actions.filter((a) => a.kind === 'rerun');
  const hasScriptAction = video.actions.some((a) => a.phase === 'script' && (a.kind === 'next' || video.status === 'SCRIPTED' || video.status === 'SCRIPT_APPROVED'));

  return (
    <section className="card space-y-3">
      {video.gate && !job && (
        <div className="rounded-md border border-amber-700 bg-amber-950/40 p-3">
          <div className="font-semibold text-amber-200">✋ {video.gate.title}</div>
          <div className="text-sm text-amber-100/80">{video.gate.callToAction}</div>
        </div>
      )}

      {job ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-mono">{job.agent}</span>
              <StatusBadge status={job.status} />
              <Link to={`/jobs/${job.id}`} className="text-xs text-slate-500 hover:text-slate-300">
                open in Live jobs →
              </Link>
            </div>
            <JobActions job={job} />
          </div>
          <JobLog events={events} className="h-56" />
        </div>
      ) : (
        <div className="space-y-3">
          {lastFailed && (
            <div className="flex items-center justify-between rounded-md border border-red-900 bg-red-950/40 p-2 text-sm">
              <span className="text-red-200">
                Last job <span className="font-mono">{lastFailed.agent}</span> failed: {lastFailed.error}
              </span>
              <JobActions job={lastFailed} />
            </div>
          )}
          {hasScriptAction && (
            <textarea
              className="input h-16"
              placeholder="Optional notes for the script writer (e.g. 'shorter hook, mention the year')"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {next.map((a) => (
              <button
                key={a.phase}
                className="btn-primary"
                disabled={!a.available || run.isPending}
                title={a.available ? '' : 'Arrives in a later milestone'}
                onClick={() => run.mutate(a.phase)}
              >
                ▶ Run next: {a.label}
                {!a.available && ' (soon)'}
              </button>
            ))}
            {reruns.map((a) => (
              <button
                key={a.phase}
                className="btn-ghost"
                disabled={!a.available || run.isPending}
                onClick={() => run.mutate(a.phase)}
              >
                ↻ Re-run: {a.label}
              </button>
            ))}
          </div>
          {run.error && <p className="text-sm text-red-400">{errorMessage(run.error)}</p>}
        </div>
      )}
    </section>
  );
}

export function VideoPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: video, error } = useQuery({ queryKey: ['video', id], queryFn: () => api.videos.get(id) });
  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.videos.update>[1]) => api.videos.update(id, patch),
    onSuccess: (v) => qc.setQueryData(['video', id], v),
  });
  const remove = useMutation({
    mutationFn: () => api.videos.remove(id),
    onSuccess: () => navigate(`/channels/${video!.channel_slug}`),
  });

  if (error) return <p className="text-red-400">{errorMessage(error)}</p>;
  if (!video) return <p className="text-slate-400">Loading…</p>;

  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to={`/channels/${video.channel_slug}`} className="text-xs text-slate-500 hover:text-slate-300">
            ← {video.channel_name}
          </Link>
          <h1 className="text-2xl font-semibold">{video.title || video.topic}</h1>
          {video.topic_brief.hook && <p className="text-sm text-slate-400">Hook idea: {video.topic_brief.hook}</p>}
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input w-auto"
            value={video.video_type}
            onChange={(e) => update.mutate({ video_type: e.target.value as VideoDetail['video_type'] })}
          >
            {VIDEO_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select
            className="input w-auto"
            value={video.format}
            onChange={(e) => update.mutate({ format: e.target.value as VideoDetail['format'] })}
          >
            {VIDEO_FORMATS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
      </div>

      <ScheduleControl video={video} />
      <Stepper video={video} />
      <ActionPanel video={video} />
      <PublishPanel video={video} />
      <QaPanel video={video} />
      <OutputPanel video={video} />
      <AssetsPanel video={video} />
      <ScriptPanel video={video} />

      <section className="card">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Job history</h2>
        {video.jobs.length === 0 ? (
          <p className="text-sm text-slate-500">No jobs yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {video.jobs.map((j) => (
              <li key={j.id} className="flex items-center gap-2">
                <StatusBadge status={j.status} />
                <Link to={`/jobs/${j.id}`} className="font-mono text-slate-300 hover:underline">
                  {j.agent}
                </Link>
                <span className="text-xs text-slate-500">{j.created_at.slice(0, 16).replace('T', ' ')}</span>
                {j.error && <span className="truncate text-xs text-red-400">{j.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <button
        className="btn-danger"
        disabled={remove.isPending || !!video.activeJob}
        onClick={() => confirm('Delete this video from the dashboard? Generated files stay in data/.') && remove.mutate()}
      >
        Delete video
      </button>
      {remove.error && <p className="text-sm text-red-400">{errorMessage(remove.error)}</p>}
    </div>
  );
}
