import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Platform, PublishPackage, QaReport, VideoDetail } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

const ICON = { pass: '✓', warn: '!', fail: '✗' } as const;
const TONE = { pass: 'text-emerald-400', warn: 'text-amber-300', fail: 'text-red-400' } as const;

export function QaPanel({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const qaArt = video.artifacts.find((a) => a.kind === 'qa');
  const render = video.artifacts.find((a) => a.kind === 'render');
  const { data: report } = useQuery({ queryKey: ['artifact', qaArt?.id], queryFn: () => api.artifactContent<QaReport>(qaArt!.id), enabled: !!qaArt });
  const [note, setNote] = useState('');
  const accept = useMutation({
    mutationFn: () => api.videos.acceptQa(video.id, note),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['video', video.id] }),
  });
  if (!qaArt || !report) return null;
  const stale = render && qaArt.meta.renderArtifactId !== render.id;
  return (
    <section className="card space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
          QA check <span className={`ml-2 normal-case ${TONE[report.verdict]}`}>{report.verdict.toUpperCase()}</span>
        </h2>
        {stale && <span className="text-xs text-amber-300">For an older render — re-run QA</span>}
      </div>
      <ul className="grid gap-1 text-sm md:grid-cols-2">
        {report.checks.map((c) => (
          <li key={c.id} className="flex gap-2">
            <span className={`w-4 font-bold ${TONE[c.status]}`}>{ICON[c.status]}</span>
            <span>
              <span className="text-slate-200">{c.label}</span> <span className="text-xs text-slate-500">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {qaArt.rejected && qaArt.notes && <p className="text-xs text-slate-500">{qaArt.notes}</p>}
      {video.status === 'ASSEMBLED' && report.verdict === 'fail' && !stale && (
        <form
          className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            accept.mutate();
          }}
        >
          <input className="input w-80" placeholder="Why it's fine anyway (e.g. intentionally 75s)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn-ghost" disabled={!note.trim() || accept.isPending}>
            Accept anyway
          </button>
          {accept.error && <span className="text-xs text-red-400">{errorMessage(accept.error)}</span>}
        </form>
      )}
    </section>
  );
}

function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost px-2 py-0.5 text-xs"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? 'Copied ✓' : label}
    </button>
  );
}

const fileHref = (video: VideoDetail, pkg: PublishPackage, file: string) => `/api/videos/${video.id}/files/publish/v${pkg.version}/${encodeURIComponent(file)}?download=1`;

export function PublishPanel({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const metaArt = video.artifacts.find((a) => a.kind === 'metadata');
  const { data: pkg } = useQuery({ queryKey: ['artifact', metaArt?.id], queryFn: () => api.artifactContent<PublishPackage>(metaArt!.id), enabled: !!metaArt });
  const [urls, setUrls] = useState<Partial<Record<Platform, string>>>({});
  const publish = useMutation({
    mutationFn: () => api.videos.markPublished(video.id, urls),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['video', video.id] }),
  });
  if (!metaArt || !pkg) return null;
  const warnings = (metaArt.meta.warnings as string[] | undefined) ?? [];

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Publish package · v{pkg.version}</h2>
        <span className="select-all font-mono text-xs text-slate-500">{pkg.dir}</span>
      </div>
      {warnings.length > 0 && (
        <ul className="text-xs text-amber-300">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2 text-xs">
        {[...pkg.files, pkg.captions, pkg.thumbnail].filter(Boolean).map((f) => (
          <a key={f} className="btn-ghost px-2 py-1 text-xs" href={fileHref(video, pkg, f!)}>
            ↓ {f}
          </a>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {pkg.platforms.map((m) => {
          const body = m.description + (m.hashtags.length ? `\n\n${m.hashtags.map((h) => `#${h}`).join(' ')}` : '');
          return (
            <div key={m.platform} className="space-y-2 rounded-md border border-slate-800 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{m.surface}</span>
                <span className="font-mono text-xs text-slate-500">{m.file}</span>
              </div>
              {m.title && (
                <div>
                  <div className="flex items-center justify-between">
                    <span className="label mb-0">Title · {m.title.length} chars</span>
                    <Copy text={m.title} />
                  </div>
                  <p className="text-slate-100">{m.title}</p>
                </div>
              )}
              <div>
                <div className="flex items-center justify-between">
                  <span className="label mb-0">
                    {m.platform === 'youtube' ? 'Description' : 'Caption'} · {body.length} chars
                  </span>
                  <Copy text={body} />
                </div>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-slate-300">{body}</p>
              </div>
              {m.tags.length > 0 && (
                <div>
                  <div className="flex items-center justify-between">
                    <span className="label mb-0">Tags</span>
                    <Copy text={m.tags.join(', ')} />
                  </div>
                  <p className="text-xs text-slate-400">{m.tags.join(', ')}</p>
                </div>
              )}
              {video.status === 'PUBLISH_READY' && (
                <input
                  className="input text-xs"
                  placeholder={`Link after posting (optional)`}
                  value={urls[m.platform] ?? ''}
                  onChange={(e) => setUrls({ ...urls, [m.platform]: e.target.value })}
                />
              )}
              {video.published_urls[m.platform] && (
                <a className="text-xs text-indigo-300 underline" href={video.published_urls[m.platform]} target="_blank" rel="noreferrer">
                  {video.published_urls[m.platform]}
                </a>
              )}
            </div>
          );
        })}
      </div>
      {video.status === 'PUBLISH_READY' && (
        <div className="flex items-center gap-2">
          <button className="btn-primary bg-emerald-700 hover:bg-emerald-600" disabled={publish.isPending} onClick={() => publish.mutate()}>
            Mark as published
          </button>
          {publish.error && <span className="text-xs text-red-400">{errorMessage(publish.error)}</span>}
        </div>
      )}
      {video.published_at && <p className="text-sm text-emerald-400">Published {video.published_at.slice(0, 16).replace('T', ' ')}</p>}
    </section>
  );
}
