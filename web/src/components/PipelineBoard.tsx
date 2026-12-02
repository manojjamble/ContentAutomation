import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { VIDEO_STATUSES, type Channel, type VideoStatus } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

export const STATUS_LABEL: Record<VideoStatus, string> = {
  IDEA: 'Idea',
  RESEARCHED: 'Researched',
  SCRIPTED: 'Scripted',
  SCRIPT_APPROVED: 'Script approved',
  ASSET_PROMPTS_READY: 'Asset prompts',
  WAITING_ASSETS: 'Waiting assets',
  ASSETS_READY: 'Assets ready',
  VOICED: 'Voiced',
  ASSEMBLED: 'Assembled',
  QA_PASSED: 'QA passed',
  PUBLISH_READY: 'Publish ready',
  PUBLISHED: 'Published',
};
export const HUMAN_GATES = new Set<VideoStatus>(['SCRIPTED', 'WAITING_ASSETS', 'PUBLISH_READY']);

export function PipelineBoard({ channel }: { channel: Channel }) {
  const { data: videos = [] } = useQuery({ queryKey: ['videos', channel.slug], queryFn: () => api.videos.list(channel.slug) });
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [topic, setTopic] = useState('');
  const create = useMutation({
    mutationFn: () => api.videos.create(channel.slug, { topic }),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ['videos', channel.slug] });
      navigate(`/videos/${v.id}`);
    },
  });

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Pipeline</h2>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (topic.trim()) create.mutate();
          }}
        >
          <input
            className="input w-72"
            placeholder="New video from your own topic…"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
          <button className="btn-ghost" disabled={!topic.trim() || create.isPending}>
            Add
          </button>
        </form>
      </div>
      {create.error && <p className="text-xs text-red-400">{errorMessage(create.error)}</p>}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {VIDEO_STATUSES.map((status) => {
          const items = videos.filter((v) => v.status === status);
          return (
            <div key={status} className="w-48 shrink-0">
              <div
                className={`mb-2 flex items-center justify-between text-xs font-medium ${HUMAN_GATES.has(status) ? 'text-amber-300' : 'text-slate-400'}`}
              >
                <span>{STATUS_LABEL[status]}</span>
                <span className="text-slate-600">{items.length || ''}</span>
              </div>
              <div className="min-h-16 space-y-2 rounded-md bg-slate-950/60 p-1.5">
                {items.map((v) => (
                  <Link
                    key={v.id}
                    to={`/videos/${v.id}`}
                    className={`block rounded border bg-slate-900 p-2 text-xs hover:border-indigo-500 ${HUMAN_GATES.has(status) && !v.current_phase ? 'border-amber-800' : 'border-slate-800'}`}
                  >
                    <div className="line-clamp-2 font-medium text-slate-100">{v.title || v.topic}</div>
                    <div className="mt-1 flex items-center justify-between text-slate-500">
                      <span>
                        {v.video_type} · {v.format}
                      </span>
                      {v.current_phase && <span className="animate-pulse text-indigo-300">● {v.current_phase}</span>}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
