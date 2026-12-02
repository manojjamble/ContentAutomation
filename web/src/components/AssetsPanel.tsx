import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import type { AssetPrompt, AssetPromptsDoc, ReadyAsset, VideoDetail } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost px-2 py-1 text-xs"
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

function AssetCard({ videoId, a, ready }: { videoId: string; a: AssetPrompt; ready?: ReadyAsset }) {
  const [open, setOpen] = useState(false);
  const url = ready && api.assets.fileUrl(videoId, ready.file, ready.artifactId);
  const full = a.prompt + (a.negative_prompt ? `\n\nNegative: ${a.negative_prompt}` : '');
  return (
    <div className={`rounded-md border p-3 text-sm ${ready ? 'border-emerald-800 bg-emerald-950/20' : 'border-slate-800'}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono font-semibold">{a.id}</span>
          <span className="rounded bg-slate-800 px-1.5 text-xs text-slate-300">
            {a.source === 'veo' ? `Veo · ${a.duration_sec}s` : 'Flow image'} · {a.aspect}
          </span>
        </div>
        {ready ? <span className="text-xs text-emerald-400">✓ {ready.file}</span> : <span className="text-xs text-amber-400">missing</span>}
      </div>
      {url &&
        (a.kind === 'video' ? (
          <video src={url} controls muted className="mb-2 max-h-48 rounded" />
        ) : (
          <img src={url} alt={a.id} className="mb-2 max-h-48 rounded object-contain" />
        ))}
      {ready?.warnings.map((w) => (
        <p key={w} className="mb-1 text-xs text-amber-300">
          ⚠ {w}
        </p>
      ))}
      <p className={`whitespace-pre-wrap text-slate-300 ${open ? '' : 'line-clamp-3'}`}>{a.prompt}</p>
      {open && a.negative_prompt && <p className="mt-1 text-xs text-slate-500">Negative: {a.negative_prompt}</p>}
      {open && a.notes && <p className="mt-1 text-xs text-sky-300">Tip: {a.notes}</p>}
      <div className="mt-2 flex items-center gap-2">
        <CopyButton text={full} />
        <button type="button" className="text-xs text-slate-500 hover:text-slate-300" onClick={() => setOpen((x) => !x)}>
          {open ? 'less' : 'more'}
        </button>
      </div>
    </div>
  );
}

export function AssetsPanel({ video }: { video: VideoDetail }) {
  const qc = useQueryClient();
  const promptsArtifact = video.artifacts.find((a) => a.kind === 'asset_prompts');
  const { data: status } = useQuery({
    queryKey: ['assets', video.id],
    queryFn: () => api.assets.status(video.id),
    enabled: !!promptsArtifact,
  });
  const { data: doc } = useQuery({
    queryKey: ['artifact', promptsArtifact?.id],
    queryFn: () => api.artifactContent<AssetPromptsDoc>(promptsArtifact!.id),
    enabled: !!promptsArtifact,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['assets', video.id] });
    qc.invalidateQueries({ queryKey: ['video', video.id] });
  };
  const upload = useMutation({ mutationFn: (files: File[]) => api.assets.upload(video.id, files), onSuccess: refresh });
  const rescan = useMutation({ mutationFn: () => api.assets.rescan(video.id), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (file: string) => api.assets.removeInbox(video.id, file), onSuccess: refresh });
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (!promptsArtifact) return null;
  const required = status?.required ?? [];
  const accepting = ['WAITING_ASSETS', 'ASSETS_READY', 'VOICED', 'ASSEMBLED', 'QA_PASSED', 'PUBLISH_READY'].includes(video.status);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length) upload.mutate(files);
  };
  const allPrompts = required.map((a) => `## ${a.id}\n${a.prompt}${a.negative_prompt ? `\nNegative: ${a.negative_prompt}` : ''}`).join('\n\n');

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
          Assets <span className="normal-case text-slate-500">· prompts v{promptsArtifact.version}</span>
        </h2>
        {required.length > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <span className={status?.missing.length ? 'text-amber-300' : 'text-emerald-400'}>
              {status?.ready.length ?? 0}/{required.length} ready
            </span>
            <CopyButton text={allPrompts} label="Copy all prompts" />
          </div>
        )}
      </div>

      {required.length === 0 ? (
        <p className="text-sm text-slate-500">This video type is fully code-rendered — no assets to supply.</p>
      ) : (
        <>
          {doc?.style_sheet && (
            <details className="rounded-md border border-slate-800 p-3 text-sm">
              <summary className="cursor-pointer text-slate-300">Channel style sheet</summary>
              <p className="mt-2 text-slate-300">{doc.style_sheet.look}</p>
              {doc.style_sheet.palette && <p className="mt-1 text-xs text-slate-500">Palette: {doc.style_sheet.palette}</p>}
              <ul className="mt-2 space-y-1">
                {doc.style_sheet.characters.map((c) => (
                  <li key={c.name}>
                    <span className="font-medium">{c.name}:</span> <span className="text-slate-400">{c.description}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {accepting && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`rounded-lg border-2 border-dashed p-5 text-center text-sm transition ${dragging ? 'border-indigo-400 bg-indigo-950/40' : 'border-slate-700'}`}
            >
              <p className="text-slate-300">
                Drop files here named <span className="font-mono">scene-01</span>, <span className="font-mono">scene-02</span>, …{' '}
                <button type="button" className="text-indigo-300 underline" onClick={() => input.current?.click()}>
                  or choose files
                </button>
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Or copy them into <span className="select-all font-mono">{status?.inboxDir}</span>. They're picked up automatically.
              </p>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                accept="video/*,image/*"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  if (files.length) upload.mutate(files);
                  e.target.value = '';
                }}
              />
              {upload.isPending && <p className="mt-2 text-indigo-300">Uploading…</p>}
              {upload.data && upload.data.accepted.length > 0 && (
                <p className="mt-2 text-emerald-400">Accepted: {upload.data.accepted.map((a) => a.id).sort().join(', ')}</p>
              )}
              {upload.error && <p className="mt-2 text-red-400">{errorMessage(upload.error)}</p>}
            </div>
          )}

          {status && status.inbox.length > 0 && (
            <div className="space-y-1 rounded-md border border-red-900 bg-red-950/30 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-red-200">Not accepted from the inbox</span>
                <button type="button" className="text-xs text-slate-400 hover:text-white" onClick={() => rescan.mutate()}>
                  rescan
                </button>
              </div>
              {status.inbox.map((p) => (
                <div key={p.file} className="flex items-center justify-between gap-2">
                  <span>
                    <span className="font-mono text-red-100">{p.file}</span> <span className="text-red-300/80">— {p.error}</span>
                  </span>
                  <button type="button" className="text-xs text-slate-400 hover:text-red-300" onClick={() => remove.mutate(p.file)}>
                    remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {required.map((a) => (
              <AssetCard key={a.id} videoId={video.id} a={a} ready={status?.ready.find((r) => r.id === a.id)} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
