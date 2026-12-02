import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Artifact, VideoDetail } from '../../../shared/types.ts';
import { api } from '../api.ts';

/** URL for a file inside the video folder, given its absolute artifact path. */
function fileUrl(video: VideoDetail, a: Artifact, download = false, fileName?: string) {
  const marker = `/videos/${video.id}/`;
  let rel = a.path.slice(a.path.indexOf(marker) + marker.length);
  if (fileName) rel = rel.replace(/[^/]+$/, fileName);
  return `/api/videos/${video.id}/files/${rel.split('/').map(encodeURIComponent).join('/')}?v=${a.id}${download ? '&download=1' : ''}`;
}


export function OutputPanel({ video }: { video: VideoDetail }) {
  const renders = video.artifacts.filter((a) => a.kind === 'render');
  const voices = video.artifacts.filter((a) => a.kind === 'voiceover');
  const [renderId, setRenderId] = useState<number | null>(null);
  const [aspectIdx, setAspectIdx] = useState(0);
  const render = renders.find((r) => r.id === renderId) ?? renders[0];
  const voice = voices[0];
  const captions = video.artifacts.find((a) => a.kind === 'captions' && a.meta.voiceArtifactId === voice?.id);
  const { data: cap } = useQuery({
    queryKey: ['artifact', captions?.id],
    queryFn: () => api.artifactContent<{ provider: string; segments: { start: number; words: { text: string }[] }[] }>(captions!.id),
    enabled: !!captions,
  });

  if (!voice && !render) return null;
  const outputs = (render?.meta.outputs as { aspect: string; file: string; width: number; height: number }[] | undefined) ?? [];
  const output = outputs[aspectIdx] ?? outputs[0];
  const vertical = output ? output.height > output.width : render ? Number(render.meta.height) > Number(render.meta.width) : video.format === 'short';

  return (
    <section className="card space-y-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Output</h2>
      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        {render && (
          <div className="space-y-2">
            <video
              key={`${render.id}-${output?.file}`}
              src={fileUrl(video, render, false, output?.file)}
              controls
              className={`rounded-lg border border-slate-800 bg-black ${vertical ? 'h-[560px]' : 'w-[640px]'}`}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              {renders.map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setRenderId(r.id);
                    setAspectIdx(0);
                  }}
                  className={`rounded border px-2 py-0.5 ${r.id === render.id ? 'border-indigo-500 text-white' : 'border-slate-700'}`}
                >
                  v{r.version}
                </button>
              ))}
              {outputs.length > 1 &&
                outputs.map((o, i) => (
                  <button
                    key={o.aspect}
                    onClick={() => setAspectIdx(i)}
                    className={`rounded border px-2 py-0.5 ${o === output ? 'border-emerald-500 text-white' : 'border-slate-700'}`}
                  >
                    {o.aspect}
                  </button>
                ))}
              <span>
                {output ? `${output.width}×${output.height}` : `${String(render.meta.width)}×${String(render.meta.height)}`} · {Number(render.meta.duration).toFixed(1)}s
                {render.meta.music ? ` · ♪ ${String(render.meta.music)}` : ''}
              </span>
              <a className="btn-ghost px-2 py-1 text-xs" href={fileUrl(video, render, true, output?.file)}>
                Download {output?.aspect ?? 'mp4'}
              </a>
            </div>
            {Array.isArray(render.meta.warnings) && render.meta.warnings.length > 0 && (
              <ul className="text-xs text-amber-300">
                {(render.meta.warnings as string[]).map((w) => (
                  <li key={w}>⚠ {w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {voice && (
          <div className="min-w-0 space-y-3 text-sm">
            <div>
              <span className="label">Voiceover v{voice.version}</span>
              <audio key={voice.id} src={fileUrl(video, voice)} controls className="w-full" />
              <p className="mt-1 text-xs text-slate-500">
                {String(voice.meta.provider)} · {String(voice.meta.voice)} · {Number(voice.meta.totalSec).toFixed(1)}s
              </p>
            </div>
            {cap && (
              <div>
                <span className="label">
                  Captions · {cap.provider === 'estimate' ? 'estimated timing (install faster-whisper for exact sync)' : 'Whisper'}
                </span>
                <div className="max-h-56 overflow-y-auto rounded-md border border-slate-800 p-2 font-mono text-xs text-slate-300">
                  {cap.segments.map((s, i) => (
                    <div key={i}>
                      <span className="text-slate-600">{s.start.toFixed(1).padStart(5, ' ')}s </span>
                      {s.words.map((w) => w.text).join(' ')}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
