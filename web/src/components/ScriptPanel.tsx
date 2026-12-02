import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Artifact, OriginalityReview, Script, VideoDetail } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

function VersionTab({ a, review, active, onClick }: { a: Artifact; review?: Artifact; active: boolean; onClick: () => void }) {
  const verdict = review?.meta.verdict as string | undefined;
  return (
    <button
      onClick={onClick}
      className={`rounded-md border px-2.5 py-1 text-xs ${active ? 'border-indigo-500 bg-indigo-950 text-white' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}
    >
      v{a.version}
      {a.approved && <span className="ml-1 text-emerald-400">✓ approved</span>}
      {a.rejected && <span className="ml-1 text-red-400">✗</span>}
      {verdict && (
        <span className={`ml-1 ${verdict === 'pass' ? 'text-emerald-400' : 'text-amber-400'}`}>
          · {verdict} {String(review!.meta.score)}
        </span>
      )}
    </button>
  );
}

function ScriptView({ s }: { s: Script }) {
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="text-lg font-semibold">{s.title}</div>
        <div className="text-xs text-slate-500">
          {s.format} · ~{s.duration_sec}s · {s.scenes.length} scenes
        </div>
      </div>
      <div className="rounded-md border border-indigo-900 bg-indigo-950/40 p-2">
        <span className="label">Hook (first 2s)</span>
        {s.hook}
      </div>
      {s.retention_beats.length > 0 && (
        <div>
          <span className="label">Retention beats</span>
          <ul className="list-disc pl-5 text-slate-300">
            {s.retention_beats.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="uppercase text-slate-500">
            <tr>
              <th className="py-1.5 pr-2">#</th>
              <th className="py-1.5 pr-2">Sec</th>
              <th className="py-1.5 pr-2">Visual</th>
              <th className="py-1.5 pr-2">On-screen text</th>
              <th className="py-1.5 pr-2">Voiceover</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800 align-top">
            {s.scenes.map((sc) => (
              <tr key={sc.n}>
                <td className="py-1.5 pr-2 text-slate-500">{sc.n}</td>
                <td className="py-1.5 pr-2 text-slate-500">{sc.duration_sec}</td>
                <td className="py-1.5 pr-2 text-slate-300">{sc.visual}</td>
                <td className="py-1.5 pr-2 font-medium text-amber-200">{sc.on_screen_text}</td>
                <td className="py-1.5 pr-2 text-slate-100">{sc.voiceover}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <span className="label">CTA</span>
        {s.cta || '—'}
      </div>
    </div>
  );
}

function ReviewView({ r, meta }: { r: OriginalityReview; meta: Record<string, unknown> }) {
  const pass = r.verdict === 'pass';
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-bold ${pass ? 'bg-emerald-900 text-emerald-200' : 'bg-amber-900 text-amber-200'}`}>
          {r.verdict.toUpperCase()}
        </span>
        <span className="text-slate-300">score {r.score}/100</span>
        <span className="text-xs text-slate-500">vs {String(meta.compared ?? 0)} past scripts</span>
      </div>
      <p className="text-slate-300">{r.summary}</p>
      {r.issues.map((i, idx) => (
        <div key={idx} className="rounded-md border border-slate-800 p-2 text-xs">
          <div className="mb-1 uppercase tracking-wide text-slate-500">
            {i.type}
            {i.similar_to ? ` · echoes ${i.similar_to}` : ''}
          </div>
          <div className="text-red-300 line-through decoration-red-500/50">“{i.quote}”</div>
          <div className="text-emerald-300">→ {i.rewrite}</div>
        </div>
      ))}
    </div>
  );
}

export function ScriptPanel({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const scripts = video.artifacts.filter((a) => a.kind === 'script');
  const reviews = video.artifacts.filter((a) => a.kind === 'review');
  const reviewFor = (a: Artifact) => reviews.find((r) => r.meta.scriptArtifactId === a.id);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = scripts.find((a) => a.id === selectedId) ?? scripts[0];
  useEffect(() => setSelectedId(null), [scripts.length]); // jump to newest when a version arrives
  const review = selected ? reviewFor(selected) : undefined;

  const { data: script } = useQuery({
    queryKey: ['artifact', selected?.id],
    queryFn: () => api.artifactContent<Script>(selected!.id),
    enabled: !!selected,
  });
  const { data: reviewData } = useQuery({
    queryKey: ['artifact', review?.id],
    queryFn: () => api.artifactContent<OriginalityReview>(review!.id),
    enabled: !!review,
  });

  const [rejecting, setRejecting] = useState(false);
  const [notes, setNotes] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['video', video.id] });
  const approve = useMutation({ mutationFn: () => api.videos.approve(video.id, selected!.id), onSuccess: refresh });
  const reject = useMutation({
    mutationFn: () => api.videos.reject(video.id, selected!.id, notes),
    onSuccess: () => {
      setRejecting(false);
      setNotes('');
      refresh();
    },
  });
  const rereview = useMutation({ mutationFn: () => api.videos.review(video.id), onSuccess: refresh });

  if (!scripts.length) return null;
  const busy = !!video.activeJob;
  const canApprove = (video.status === 'SCRIPTED' || video.status === 'SCRIPT_APPROVED') && !selected.approved;
  const err = approve.error ?? reject.error ?? rereview.error;

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Script</h2>
          {scripts.map((a) => (
            <VersionTab key={a.id} a={a} review={reviewFor(a)} active={a.id === selected.id} onClick={() => setSelectedId(a.id)} />
          ))}
        </div>
        <div className="flex gap-2">
          {canApprove && (
            <button className="btn-primary bg-emerald-700 hover:bg-emerald-600" disabled={busy || approve.isPending} onClick={() => approve.mutate()}>
              Approve v{selected.version}
            </button>
          )}
          {!selected.rejected && (
            <button className="btn-danger" disabled={busy} onClick={() => setRejecting((x) => !x)}>
              Reject…
            </button>
          )}
        </div>
      </div>

      {rejecting && (
        <form
          className="space-y-2 rounded-md border border-red-900 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            reject.mutate();
          }}
        >
          <label className="label">What should change? (sent to the writer on the next run)</label>
          <textarea className="input h-20" value={notes} onChange={(e) => setNotes(e.target.value)} autoFocus />
          <button className="btn-danger" disabled={!notes.trim() || reject.isPending}>
            Reject v{selected.version}
          </button>
        </form>
      )}
      {selected.rejected && selected.notes && (
        <p className="rounded-md border border-red-900 bg-red-950/40 p-2 text-sm text-red-200">Rejected: {selected.notes}</p>
      )}
      {err && <p className="text-sm text-red-400">{errorMessage(err)}</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div>{script ? <ScriptView s={script} /> : <p className="text-sm text-slate-500">Loading…</p>}</div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="label mb-0">Originality review</span>
            <button className="text-xs text-slate-400 hover:text-white disabled:opacity-40" disabled={busy || rereview.isPending} onClick={() => rereview.mutate()}>
              re-run review
            </button>
          </div>
          {review && reviewData ? (
            <ReviewView r={reviewData} meta={review.meta} />
          ) : (
            <p className="text-sm text-slate-500">{busy ? 'Review in progress…' : 'Not reviewed yet.'}</p>
          )}
        </div>
      </div>
    </section>
  );
}
