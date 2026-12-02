import fs from 'node:fs';
import path from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import type { AssetPromptsDoc, AssetStatus, InboxProblem, ReadyAsset, Video } from '../../../shared/types.ts';
import type { Bus } from '../jobs/bus.ts';
import { applyHumanAction, statusIndex } from '../pipeline/stateMachine.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { probe, probeWarnings, validateAssetFile } from './validate.ts';

interface Deps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  bus: Bus;
  videoDir: (slug: string, videoId: string) => string;
  probe?: typeof probe; // injectable for tests
}

export interface ProcessResult {
  accepted: { file: string; id: string; warnings: string[] }[];
  problems: InboxProblem[];
  completed: boolean; // moved WAITING_ASSETS → ASSETS_READY
}

const isHidden = (f: string) => f.startsWith('.') || f.endsWith('.part') || f.endsWith('.crdownload');

/**
 * Asset inbox for the WAITING_ASSETS gate: validates files dropped into `assets/inbox/`,
 * moves accepted ones to `assets/ready/<scene-NN>.<ext>` (previous file archived, never overwritten),
 * records an `asset` artifact per accepted file, and advances the video once every required asset is ready.
 */
export class AssetInbox {
  private chains = new Map<string, Promise<unknown>>();
  private watcher: FSWatcher | null = null;
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(private d: Deps) {}

  dirs(video: Video) {
    const ch = this.d.channels.get(video.channel_id)!;
    const root = path.join(this.d.videoDir(ch.slug, video.id), 'assets');
    return { root, inbox: path.join(root, 'inbox'), ready: path.join(root, 'ready'), archive: path.join(root, 'ready', '.replaced') };
  }

  plan(videoId: string): { doc: AssetPromptsDoc | null; artifactId: number | null } {
    const a = this.d.artifacts.latest(videoId, 'asset_prompts');
    if (!a || !fs.existsSync(a.path)) return { doc: null, artifactId: null };
    return { doc: JSON.parse(fs.readFileSync(a.path, 'utf8')), artifactId: a.id };
  }

  /** Latest accepted artifact per asset id whose file is still in assets/ready. */
  private readyAssets(video: Video): ReadyAsset[] {
    const { ready } = this.dirs(video);
    const latest = new Map<string, ReadyAsset>();
    for (const a of this.d.artifacts.list(video.id, 'asset')) {
      const id = String(a.meta.assetId);
      if (latest.has(id) || !fs.existsSync(a.path) || path.dirname(a.path) !== ready) continue;
      latest.set(id, { id, file: path.basename(a.path), bytes: Number(a.meta.bytes ?? 0), artifactId: a.id, warnings: (a.meta.warnings as string[]) ?? [] });
    }
    return [...latest.values()].sort((x, y) => x.id.localeCompare(y.id));
  }

  videoStatus(videoId: string) {
    return this.d.videos.get(videoId)?.status;
  }

  /** Highest asset artifact id so far — pair with acceptedSince() to report what an upload produced. */
  lastAssetId(videoId: string): number {
    return Math.max(0, ...this.d.artifacts.list(videoId, 'asset').map((a) => a.id));
  }

  /** Assets accepted after `afterId`, whether by this request or by the folder watcher racing it. */
  acceptedSince(videoId: string, afterId: number, originalNames?: string[]): ProcessResult['accepted'] {
    return this.d.artifacts
      .list(videoId, 'asset')
      .filter((a) => a.id > afterId && (!originalNames || originalNames.includes(String(a.meta.originalName))))
      .sort((x, y) => x.id - y.id)
      .map((a) => ({ file: String(a.meta.originalName), id: String(a.meta.assetId), warnings: (a.meta.warnings as string[]) ?? [] }));
  }

  status(videoId: string): AssetStatus {
    const video = this.d.videos.get(videoId);
    if (!video) throw Object.assign(new Error('Video not found'), { statusCode: 404 });
    const { doc, artifactId } = this.plan(videoId);
    const required = doc?.assets ?? [];
    const ready = this.readyAssets(video).filter((r) => required.some((q) => q.id === r.id));
    const { inbox } = this.dirs(video);
    const files = fs.existsSync(inbox) ? fs.readdirSync(inbox).filter((f) => !isHidden(f) && fs.statSync(path.join(inbox, f)).isFile()) : [];
    const problems = files.map((f) => ({ file: f, error: this.check(video, required, path.join(inbox, f)) ?? 'Waiting to be processed' }));
    return {
      required,
      ready,
      missing: required.filter((q) => !ready.some((r) => r.id === q.id)).map((q) => q.id),
      inbox: problems,
      promptsArtifactId: artifactId,
      inboxDir: inbox,
    };
  }

  /** Returns an error message, or null when the file is acceptable right now. */
  private check(video: Video, required: AssetPromptsDoc['assets'], file: string): string | null {
    if (!required.length) return 'Asset prompts aren\'t ready yet (or this video type needs no assets)';
    if (statusIndex(video.status) < statusIndex('WAITING_ASSETS')) return `Video is ${video.status}; assets are accepted from WAITING_ASSETS on`;
    const v = validateAssetFile(file, required);
    return v.ok ? null : v.error;
  }

  /** Process the inbox of one video (serialized per video). */
  process(videoId: string): Promise<ProcessResult> {
    const prev = this.chains.get(videoId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(() => this.processNow(videoId));
    this.chains.set(videoId, next);
    return next;
  }

  private async processNow(videoId: string): Promise<ProcessResult> {
    const result: ProcessResult = { accepted: [], problems: [], completed: false };
    const video = this.d.videos.get(videoId);
    if (!video) return result;
    const { inbox, ready, archive } = this.dirs(video);
    if (!fs.existsSync(inbox)) return result;
    const required = this.plan(videoId).doc?.assets ?? [];

    for (const name of fs.readdirSync(inbox).sort()) {
      const file = path.join(inbox, name);
      if (isHidden(name) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      const err = this.check(video, required, file);
      if (err) {
        result.problems.push({ file: name, error: err });
        continue;
      }
      const v = validateAssetFile(file, required);
      if (!v.ok) continue;
      fs.mkdirSync(ready, { recursive: true });
      const dest = path.join(ready, v.canonical);
      // Archive whatever is currently ready for this id (any extension) — never overwrite.
      for (const existing of fs.readdirSync(ready).filter((f) => f.startsWith(`${v.asset.id}.`))) {
        fs.mkdirSync(archive, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.renameSync(path.join(ready, existing), path.join(archive, `${stamp}-${existing}`));
      }
      fs.renameSync(file, dest);
      const warnings = probeWarnings(await (this.d.probe ?? probe)(dest), v.asset);
      const bytes = fs.statSync(dest).size;
      this.d.artifacts.add({ videoId, kind: 'asset', path: dest, meta: { assetId: v.asset.id, originalName: name, bytes, warnings } });
      result.accepted.push({ file: name, id: v.asset.id, warnings });
    }

    const fresh = this.d.videos.get(videoId)!;
    if (fresh.status === 'WAITING_ASSETS' && required.length && this.status(videoId).missing.length === 0) {
      this.d.videos.update(videoId, { status: applyHumanAction('assets_complete', fresh.status) });
      result.completed = true;
    }
    if (result.accepted.length || result.completed || result.problems.length) this.d.bus.videoUpdated(videoId);
    return result;
  }

  /** Watch every video inbox under `<dataDir>/channels`. Picks up files dropped while the server was off. */
  start(channelsDir: string, opts: { stabilityMs?: number } = {}): Promise<void> {
    fs.mkdirSync(channelsDir, { recursive: true });
    const re = /[\\/]videos[\\/]([^\\/]+)[\\/]assets[\\/]inbox[\\/][^\\/]+$/;
    this.watcher = watch(channelsDir, {
      ignoreInitial: false,
      awaitWriteFinish: { stabilityThreshold: opts.stabilityMs ?? 800, pollInterval: 100 },
      ignored: (p: string) => /[\\/](ready|render|voice|publish|research|script|prompts[^\\/]*)[\\/]/.test(p) && !re.test(p),
    });
    const onFile = (p: string) => {
      const m = re.exec(p);
      if (!m) return;
      const id = m[1];
      clearTimeout(this.timers.get(id));
      this.timers.set(
        id,
        setTimeout(() => {
          this.timers.delete(id);
          void this.process(id).catch((err) => console.error(`Asset inbox ${id}:`, err));
        }, 150),
      );
    };
    this.watcher.on('add', onFile).on('change', onFile);
    return new Promise((resolve) => this.watcher!.on('ready', () => resolve()));
  }

  async stop() {
    this.timers.forEach((t) => clearTimeout(t));
    await this.watcher?.close();
    await Promise.allSettled([...this.chains.values()]);
  }
}
