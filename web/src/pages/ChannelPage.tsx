import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import type { Channel, ChannelInput } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';
import { ChannelForm } from '../components/ChannelForm.tsx';
import { PipelineBoard } from '../components/PipelineBoard.tsx';
import { GenerateTopicsButton, TopicResearchPanel } from '../components/TopicResearchPanel.tsx';

export function ChannelPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: channel, isLoading, error } = useQuery({
    queryKey: ['channel', id],
    queryFn: () => api.channels.get(id),
  });

  const save = useMutation({
    mutationFn: (v: ChannelInput) => api.channels.update(channel!.id, v),
    onSuccess: (ch) => {
      qc.invalidateQueries({ queryKey: ['channels'] });
      qc.setQueryData(['channel', ch.slug], ch);
      if (ch.slug !== id) navigate(`/channels/${ch.slug}`, { replace: true });
    },
  });

  const remove = useMutation({
    mutationFn: () => api.channels.remove(channel!.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['channels'] });
      navigate('/');
    },
  });

  if (isLoading) return <p className="text-slate-400">Loading…</p>;
  if (error || !channel) return <p className="text-red-400">{error ? errorMessage(error) : 'Not found'}</p>;

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{channel.name}</h1>
          <p className="text-sm text-slate-400">{channel.niche}</p>
        </div>
        <GenerateTopicsButton channel={channel} />
      </div>

      <PipelineBoard channel={channel} />

      <TopicResearchPanel channel={channel} />

      <section className="card">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-400">Channel config</h2>
        <ChannelForm
          key={channel.id + channel.slug}
          initial={toInput(channel)}
          submitLabel={save.isSuccess && !save.isPending ? 'Saved ✓' : 'Save changes'}
          busy={save.isPending}
          error={save.error ? errorMessage(save.error) : null}
          onSubmit={(v) => save.mutate(v)}
        />
      </section>

      <MusicInfo channel={channel} />

      <section className="card border-red-950">
        <button
          className="btn-danger"
          disabled={remove.isPending}
          onClick={() => {
            if (confirm(`Delete channel "${channel.name}" and all its videos? This cannot be undone.`)) remove.mutate();
          }}
        >
          Delete channel
        </button>
      </section>
    </div>
  );
}

function MusicInfo({ channel }: { channel: Channel }) {
  const { data } = useQuery({ queryKey: ['music', channel.slug], queryFn: () => api.channels.music(channel.slug) });
  if (!data) return null;
  return (
    <section className="card text-sm">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Music &amp; branding</h2>
      <p className="text-slate-400">
        {data.files.length ? `${data.files.length} track(s): ${data.files.join(', ')}` : 'No tracks yet — videos render with voice only.'}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Drop royalty-free tracks (mp3/wav/m4a) into <span className="select-all font-mono">{data.dir}</span>. One is picked per video and ducked under the voice.
      </p>
      <p className="mt-3 text-slate-400">
        Intro: {data.brand.intro ?? '—'} · Outro: {data.brand.outro ?? '—'}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Optional <span className="font-mono">intro.mp4</span> / <span className="font-mono">outro.mp4</span> in{' '}
        <span className="select-all font-mono">{data.brand.dir}</span> are added to character-speaking and cinematic videos.
      </p>
    </section>
  );
}

function toInput({ id: _id, created_at: _c, ...rest }: Channel): ChannelInput {
  return rest;
}
