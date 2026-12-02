import fs from 'node:fs';
import path from 'node:path';
import type { AssetStatus, QaCheck, QaReport, QaStatus, Script, Video } from '../../../shared/types.ts';
import type { CaptionSegment } from '../../../renderers/remotion/types.ts';
import type { PhaseHandler } from '../jobs/queue.ts';
import { bins, run } from '../media/proc.ts';
import { statusAfterPhase } from '../pipeline/stateMachine.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { readJson } from './script.ts';

export interface MediaFacts {
  file: string;
  width: number;
  height: number;
  duration: number;
  vcodec: string;
  pixfmt: string;
  fps: number;
  acodec: string | null;
  sampleRate: number | null;
  lufs: number | null;
  truePeak: number | null;
  silences: { start: number; end: number }[];
}

export async function mediaFacts(file: string, signal?: AbortSignal): Promise<MediaFacts> {
  const j = JSON.parse(
    await run(bins.ffprobe(), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate:format=duration', '-of', 'json', file], { signal }),
  );
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video') ?? {};
  const a = j.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  const [num, den] = String(v.r_frame_rate ?? '0/1').split('/').map(Number);
  const facts: MediaFacts = {
    file,
    width: v.width,
    height: v.height,
    duration: Number(j.format.duration),
    vcodec: v.codec_name,
    pixfmt: v.pix_fmt,
    fps: den ? num / den : 0,
    acodec: a?.codec_name ?? null,
    sampleRate: a ? Number(a.sample_rate) : null,
    lufs: null,
    truePeak: null,
    silences: [],
  };
  if (a) {
    // ebur128 for integrated loudness + true peak; silencedetect for dead air (≥ 2s below -50 dB).
    const err = await run(bins.ffmpeg(), ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'silencedetect=n=-50dB:d=2,ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { signal, stderr: true });
    const i = /I:\s+(-?[\d.]+) LUFS/.exec(err.slice(err.lastIndexOf('Summary:')));
    const p = /True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(err.slice(err.lastIndexOf('Summary:')));
    facts.lufs = i ? Number(i[1]) : null;
    facts.truePeak = p && p[1] !== '-inf' ? Number(p[1]) : null;
    const starts = [...err.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
    const ends = [...err.matchAll(/silence_end: (-?[\d.]+)/g)].map((m) => Number(m[1]));
    facts.silences = starts.map((s, k) => ({ start: Math.max(0, s), end: ends[k] ?? facts.duration }));
  }
  return facts;
}

const words = (t: string) => t.toLowerCase().replace(/^[A-Z][A-Z ]{1,20}:\s*/i, '').split(/[^\p{L}\p{N}']+/u).filter(Boolean);

/** Share of the script's spoken words that Whisper heard (order-insensitive). */
export function speechMatch(scriptText: string, heard: string): number {
  const want = words(scriptText);
  if (!want.length) return 1;
  const bag = new Map<string, number>();
  for (const w of words(heard)) bag.set(w, (bag.get(w) ?? 0) + 1);
  let hit = 0;
  for (const w of want) {
    const n = bag.get(w) ?? 0;
    if (n > 0) {
      hit++;
      bag.set(w, n - 1);
    }
  }
  return hit / want.length;
}

export interface QaInput {
  video: Pick<Video, 'format' | 'video_type'>;
  outputs: { aspect: string; facts: MediaFacts }[];
  expectedDuration: number; // voice timeline (+ intro/outro)
  captions: { provider: string; segments: CaptionSegment[] };
  script: Script;
  assets: Pick<AssetStatus, 'required' | 'missing' | 'ready'> | null;
  voiceIsPlaceholder: boolean;
}

/** Pure checklist from measured facts (easy to unit test). */
export function evaluateQa(q: QaInput): QaCheck[] {
  const checks: QaCheck[] = [];
  const add = (id: string, label: string, status: QaStatus, detail: string) => checks.push({ id, label, status, detail });
  const primary = q.outputs[0].facts;

  for (const { aspect, facts } of q.outputs) {
    const [w, h] = aspect === '9:16' ? [1080, 1920] : [1920, 1080];
    add(`format-${aspect}`, `Format ${aspect}`, facts.width === w && facts.height === h ? 'pass' : 'fail', `${facts.width}×${facts.height}, ${facts.vcodec}/${facts.pixfmt}, ${facts.fps.toFixed(2)} fps`);
    const codecOk = facts.vcodec === 'h264' && facts.pixfmt === 'yuv420p' && facts.acodec === 'aac';
    add(`codec-${aspect}`, `Codecs ${aspect}`, codecOk ? 'pass' : 'fail', `video ${facts.vcodec} ${facts.pixfmt}, audio ${facts.acodec ?? 'none'}${facts.sampleRate ? ` @ ${facts.sampleRate} Hz` : ''}`);
  }

  const d = primary.duration;
  if (q.video.format === 'short') {
    add('duration-platform', 'Duration fits short-form', d > 180 ? 'fail' : d > 60 ? 'warn' : d < 5 ? 'warn' : 'pass', `${d.toFixed(1)}s${d > 60 ? ' — over 60s: check each platform’s current Shorts/Reels limit' : ''}`);
  } else {
    add('duration-platform', 'Duration fits long-form', d < 60 ? 'warn' : 'pass', `${(d / 60).toFixed(1)} min`);
  }
  const drift = Math.abs(d - q.expectedDuration);
  add('duration-timeline', 'Matches voice timeline', drift <= 0.5 ? 'pass' : drift <= 1.5 ? 'warn' : 'fail', `${d.toFixed(2)}s vs ${q.expectedDuration.toFixed(2)}s expected`);

  if (!primary.acodec) add('audio', 'Audio track', 'fail', 'No audio stream');
  else {
    const l = primary.lufs;
    add('loudness', 'Loudness ≈ −14 LUFS', l === null ? 'warn' : Math.abs(l + 14) <= 1.5 ? 'pass' : Math.abs(l + 14) <= 3 ? 'warn' : 'fail', l === null ? 'Could not measure' : `${l.toFixed(1)} LUFS integrated`);
    const tp = primary.truePeak;
    add('peak', 'True peak ≤ −1 dBTP', tp === null ? 'warn' : tp <= -1 ? 'pass' : tp <= 0 ? 'warn' : 'fail', tp === null ? 'Could not measure' : `${tp.toFixed(1)} dBTP`);
    const silent = primary.silences.reduce((a, s) => a + (s.end - s.start), 0);
    add(
      'silence',
      'No dead air',
      q.voiceIsPlaceholder ? 'warn' : primary.silences.length ? (silent > d * 0.25 ? 'fail' : 'warn') : 'pass',
      q.voiceIsPlaceholder
        ? 'Voice is the offline silent placeholder — switch TTS to edge for a real voice'
        : primary.silences.length
          ? `${primary.silences.length} gap(s) ≥ 2s: ${primary.silences.map((s) => `${s.start.toFixed(1)}–${s.end.toFixed(1)}s`).join(', ')}`
          : 'No gaps ≥ 2s',
    );
  }

  const segs = q.captions.segments;
  const ordered = segs.every((s, i) => s.end >= s.start && (i === 0 || s.start >= segs[i - 1].start - 0.01));
  const inside = segs.every((s) => s.end <= q.expectedDuration + 0.5);
  add('captions-timing', 'Captions present and in range', !segs.length ? 'fail' : ordered && inside ? 'pass' : 'fail', segs.length ? `${segs.length} segments, ${ordered ? 'ordered' : 'out of order'}, ${inside ? 'within the video' : 'run past the end'}` : 'No captions');
  const spoken = q.script.scenes.map((s) => s.voiceover).join(' ');
  if (q.captions.provider === 'whisper') {
    const m = speechMatch(spoken, segs.flatMap((s) => s.words.map((w) => w.text)).join(' '));
    add('captions-sync', 'Captions match the script (Whisper)', m >= 0.8 ? 'pass' : m >= 0.6 ? 'warn' : 'fail', `${Math.round(m * 100)}% of script words heard`);
  } else {
    add('captions-sync', 'Caption sync', 'warn', 'Timing estimated from the script (faster-whisper not available) — check by eye');
  }

  if (q.assets && q.assets.required.length) {
    add('assets', 'All assets supplied', q.assets.missing.length ? 'fail' : 'pass', q.assets.missing.length ? `Missing: ${q.assets.missing.join(', ')}` : `${q.assets.ready.length}/${q.assets.required.length} ready`);
    const warned = q.assets.ready.filter((r) => r.warnings.length);
    if (warned.length) add('asset-warnings', 'Asset warnings', 'warn', warned.map((r) => `${r.id}: ${r.warnings.join('; ')}`).join(' · '));
  }
  return checks;
}

export const verdictOf = (checks: QaCheck[]): QaStatus => (checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'pass');

interface Deps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  videoDir: (slug: string, videoId: string) => string;
  assetStatus: (videoId: string) => AssetStatus;
}

export function qaHandler(deps: Deps): PhaseHandler {
  return {
    phase: 'qa',
    agent: 'qa-checker',
    usesRunner: false,
    async execute({ job, emit, signal }) {
      const video = deps.videos.get(job.video_id ?? '');
      if (!video) throw new Error(`Video ${job.video_id} not found`);
      const ch = deps.channels.get(video.channel_id)!;
      const render = deps.artifacts.latest(video.id, 'render');
      if (!render) throw new Error('Nothing rendered yet');
      const voice = deps.artifacts.get(Number(render.meta.voiceArtifactId));
      const captionsArt = deps.artifacts.get(Number(render.meta.captionsArtifactId));
      const scriptArt = deps.artifacts.approved(video.id, 'script');
      if (!voice || !captionsArt || !scriptArt) throw new Error('Render is missing its voice/captions/script records');

      const outs = (render.meta.outputs as { aspect: string; file: string }[] | undefined) ?? [{ aspect: video.format === 'short' ? '9:16' : '16:9', file: path.basename(render.path) }];
      const outputs = [];
      for (const o of outs) {
        const file = path.join(path.dirname(render.path), o.file);
        if (!fs.existsSync(file)) throw new Error(`Output missing on disk: ${o.file}`);
        emit({ type: 'log', level: 'info', message: `Measuring ${o.file}…` });
        outputs.push({ aspect: o.aspect, facts: await mediaFacts(file, signal) });
      }
      const brandSec = ((render.meta.branding as string[] | undefined) ?? []).reduce((a, b) => a + Number(/([\d.]+)s$/.exec(b)?.[1] ?? 0), 0);
      const checks = evaluateQa({
        video,
        outputs,
        expectedDuration: Number(voice.meta.totalSec) + brandSec,
        captions: readJson(captionsArt.path),
        script: readJson<Script>(scriptArt.path),
        assets: deps.assetStatus(video.id),
        voiceIsPlaceholder: voice.meta.provider === 'silent',
      });
      const report: QaReport = { verdict: verdictOf(checks), checks, renderArtifactId: render.id };
      const dir = path.join(deps.videoDir(ch.slug, video.id), 'render');
      const version = deps.artifacts.nextVersion(video.id, 'qa');
      const file = path.join(dir, `qa.v${version}.json`);
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      deps.artifacts.add({ videoId: video.id, kind: 'qa', path: file, version, meta: { verdict: report.verdict, renderArtifactId: render.id, fails: checks.filter((c) => c.status === 'fail').length, warns: checks.filter((c) => c.status === 'warn').length } });
      for (const c of checks) emit({ type: 'log', level: c.status === 'fail' ? 'error' : c.status === 'warn' ? 'warn' : 'info', message: `${c.status.toUpperCase()} ${c.label}: ${c.detail}` });

      // Failures keep the video at ASSEMBLED (fix and re-render, or accept explicitly); pass/warn moves on.
      if (report.verdict !== 'fail') deps.videos.update(video.id, { status: statusAfterPhase('qa') });
      return { result: { verdict: report.verdict } };
    },
  };
}
