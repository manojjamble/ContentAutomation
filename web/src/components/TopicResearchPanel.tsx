import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Channel, TopicResearchResult } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';
import { useJobStream } from '../hooks/useStreams.ts';
import { JobActions, JobLog, StatusBadge } from './JobBits.tsx';

export function GenerateTopicsButton({ channel }: { channel: Channel }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['research', channel.slug], queryFn: () => api.research.latest(channel.slug) });
  const active = data?.latestJob && ['queued', 'running'].includes(data.latestJob.status);
  const start = useMutation({
    mutationFn: () => api.research.start(channel.slug),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['research', channel.slug] }),
  });
  return (
    <div className="flex flex-col items-end gap-1">
      <button className="btn-primary" disabled={!!active || start.isPending} onClick={() => start.mutate()}>
        {active ? 'Researching…' : 'Generate topic ideas'}
      </button>
      {start.error && <span className="text-xs text-red-400">{errorMessage(start.error)}</span>}
    </div>
  );
}

export function TopicResearchPanel({ channel }: { channel: Channel }) {
  const { data } = useQuery({ queryKey: ['research', channel.slug], queryFn: () => api.research.latest(channel.slug) });
  const latest = data?.latestJob ?? null;
  const showLive = latest && latest.status !== 'succeeded';
  const { events, job: liveJob } = useJobStream(showLive ? latest.id : null);
  const job = liveJob ?? latest;
  const result = data?.latestSuccess?.result as TopicResearchResult | undefined;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [picking, setPicking] = useState<number | null>(null);
  const { data: videos = [] } = useQuery({ queryKey: ['videos', channel.slug], queryFn: () => api.videos.list(channel.slug) });
  const usedBy = (rank: number) =>
    videos.find((v) => v.topic_brief.researchJobId === data?.latestSuccess?.id && v.topic_brief.rank === rank);
  const pick = useMutation({
    mutationFn: (rank: number) => api.videos.create(channel.slug, { researchJobId: data!.latestSuccess!.id, rank }),
    onMutate: (rank) => setPicking(rank),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ['videos', channel.slug] });
      navigate(`/videos/${v.id}`);
    },
    onSettled: () => setPicking(null),
  });

  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Topic ideas</h2>
        {latest && (
          <Link to={`/jobs/${latest.id}`} className="text-xs text-slate-500 hover:text-slate-300">
            last run: {latest.created_at.slice(0, 16).replace('T', ' ')} →
          </Link>
        )}
      </div>

      {showLive && job && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-mono">{job.agent}</span>
              <StatusBadge status={job.status} />
            </div>
            <JobActions job={job} />
          </div>
          {job.error && <p className="text-sm text-red-300">{job.error}</p>}
          <JobLog events={events} className="h-64" />
        </div>
      )}

      {result ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Topic</th>
                <th className="py-2 pr-3">Hook</th>
                <th className="py-2 pr-3">Angle / evidence</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 align-top">
              {result.topics.map((t) => (
                <tr key={t.rank}>
                  <td className="py-2 pr-3 text-slate-500">{t.rank}</td>
                  <td className="py-2 pr-3 font-medium">{t.title}</td>
                  <td className="py-2 pr-3 text-slate-300">{t.hook}</td>
                  <td className="py-2 pr-3 text-slate-400">
                    <div>{t.angle}</div>
                    <div className="mt-1 text-xs text-slate-500">{t.evidence}</div>
                  </td>
                  <td className="py-2">
                    {usedBy(t.rank) ? (
                      <Link to={`/videos/${usedBy(t.rank)!.id}`} className="whitespace-nowrap text-xs text-emerald-400 hover:underline">
                        ✓ in pipeline →
                      </Link>
                    ) : (
                      <button className="btn-ghost whitespace-nowrap" disabled={pick.isPending} onClick={() => pick.mutate(t.rank)}>
                        {picking === t.rank ? 'Creating…' : 'Use topic →'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pick.error && <p className="mt-2 text-xs text-red-400">{errorMessage(pick.error)}</p>}
          <p className="mt-2 text-xs text-slate-500">Saved to {result.topicsPath}</p>
        </div>
      ) : (
        !showLive && <p className="text-sm text-slate-500">No topics yet. Click “Generate topic ideas”.</p>
      )}
    </section>
  );
}
