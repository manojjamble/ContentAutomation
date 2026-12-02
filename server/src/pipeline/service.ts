import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  VIDEO_FORMATS,
  VIDEO_STATUSES,
  VIDEO_TYPES,
  type Job,
  type NeedsActionItem,
  type TopicResearchResult,
  type VideoDetail,
} from '../../../shared/types.ts';
import type { JobQueue } from '../jobs/queue.ts';
import type { JobRepo } from '../jobs/repo.ts';
import { VIDEO_SUBDIRS } from '../paths.ts';
import type { ArtifactRepo } from '../repos/artifacts.ts';
import type { ChannelRepo } from '../repos/channels.ts';
import type { VideoRepo } from '../repos/videos.ts';
import { getRenderer } from '../../../renderers/index.ts';
import { actionsFor, applyHumanAction, canRunPhase, gateFor, getPhase, TransitionError } from './stateMachine.ts';

export const createVideoSchema = z
  .object({
    title: z.string().max(200).default(''),
    topic: z.string().max(500).default(''),
    video_type: z.enum(VIDEO_TYPES).optional(),
    format: z.enum(VIDEO_FORMATS).default('short'),
    hook: z.string().max(1000).optional(),
    angle: z.string().max(2000).optional(),
    evidence: z.string().max(4000).optional(),
    // Pick from a research run instead of typing the topic:
    researchJobId: z.string().optional(),
    rank: z.number().int().optional(),
  })
  .refine((v) => v.title || v.topic || (v.researchJobId && v.rank), { message: 'Give a title, a topic, or a research topic to use' });

export const updateVideoSchema = z
  .object({
    title: z.string().max(200),
    topic: z.string().max(500),
    video_type: z.enum(VIDEO_TYPES),
    format: z.enum(VIDEO_FORMATS),
    scheduled_at: z.string().datetime({ offset: true }).nullable(),
  })
  .partial();

const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

interface Deps {
  videos: VideoRepo;
  channels: ChannelRepo;
  artifacts: ArtifactRepo;
  jobs: JobRepo;
  queue: () => JobQueue;
  videoDir: (slug: string, videoId: string) => string;
  implementedPhases: Set<string>;
  /** Dynamic call-to-action for the WAITING_ASSETS gate ("Drop 6 Veo clips named scene-01..06 …"). */
  assetGate?: (videoId: string) => string | null;
}

export class PipelineService {
  constructor(private d: Deps) {}

  createVideo(channelIdOrSlug: string | number, raw: unknown) {
    const ch = this.d.channels.get(channelIdOrSlug);
    if (!ch) throw httpError(404, 'Channel not found');
    const input = createVideoSchema.parse(raw);
    let { title, topic } = input;
    let brief: Record<string, unknown> = { hook: input.hook, angle: input.angle, evidence: input.evidence };

    if (input.researchJobId && input.rank) {
      const job = this.d.jobs.get(input.researchJobId);
      const result = job?.result as TopicResearchResult | undefined;
      const t = result?.topics.find((x) => x.rank === input.rank);
      if (!job || job.channel_id !== ch.id || !t) throw httpError(404, 'Research topic not found');
      title ||= t.title;
      topic ||= t.title;
      brief = { hook: t.hook, angle: t.angle, evidence: t.evidence, researchJobId: job.id, rank: t.rank };
    }

    const video = this.d.videos.create({
      channel_id: ch.id,
      title: title || topic,
      topic,
      video_type: input.video_type ?? ch.default_video_type,
      format: input.format,
      topic_brief: brief,
      status: topic ? 'RESEARCHED' : 'IDEA',
    });
    const dir = this.d.videoDir(ch.slug, video.id);
    for (const sub of VIDEO_SUBDIRS) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    fs.writeFileSync(path.join(dir, 'research', 'topic.json'), JSON.stringify({ title: video.title, topic, ...brief }, null, 2));
    return video;
  }

  detail(id: string): VideoDetail {
    const v = this.d.videos.get(id);
    if (!v) throw httpError(404, 'Video not found');
    const ch = this.d.channels.get(v.channel_id)!;
    return {
      ...v,
      channel_slug: ch.slug,
      channel_name: ch.name,
      artifacts: this.d.artifacts.list(id),
      jobs: this.d.jobs.list({ videoId: id, limit: 50 }),
      activeJob: this.d.jobs.activeForVideo(id) ?? null,
      actions: actionsFor(v.status, this.implementedFor(v.video_type)),
      gate: this.gate(v.id, v.status),
    };
  }

  runPhase(videoId: string, phase: string, input: { notes?: string } = {}): Job {
    const v = this.d.videos.get(videoId);
    if (!v) throw httpError(404, 'Video not found');
    if (!getPhase(phase)) throw httpError(404, `Unknown phase: ${phase}`);
    if (!this.implementedFor(v.video_type).has(phase)) throw httpError(501, `Phase "${phase}" is not implemented yet for ${v.video_type}`);
    if (!canRunPhase(phase, v.status).ok) throw new TransitionError(`Can't run ${phase} while video is ${v.status}`);
    this.assertIdle(videoId);
    const agent = phase === 'assemble' ? (getRenderer(v.video_type).assemblerAgent ?? 'ffmpeg-assembler') : undefined;
    return this.d.queue().enqueue({ phase, videoId, channelId: v.channel_id, input, agent });
  }

  rerunReview(videoId: string): Job {
    const v = this.d.videos.get(videoId);
    if (!v) throw httpError(404, 'Video not found');
    const script = this.d.artifacts.latest(videoId, 'script');
    if (!script) throw new TransitionError('No script to review yet');
    this.assertIdle(videoId);
    return this.d.queue().enqueue({ phase: 'review', videoId, channelId: v.channel_id, input: { scriptArtifactId: script.id } });
  }

  approveArtifact(videoId: string, artifactId: number) {
    const v = this.d.videos.get(videoId);
    const a = this.d.artifacts.get(artifactId);
    if (!v || !a || a.video_id !== videoId) throw httpError(404, 'Artifact not found');
    if (a.kind !== 'script') throw new TransitionError(`Approving ${a.kind} artifacts is not supported yet`);
    this.assertIdle(videoId);
    // Approve from the gate, or swap which version is approved while still at SCRIPT_APPROVED.
    if (v.status === 'SCRIPTED') this.d.videos.update(videoId, { status: applyHumanAction('approve_script', v.status) });
    else if (v.status !== 'SCRIPT_APPROVED') throw new TransitionError(`Script can only be approved at SCRIPTED (video is ${v.status}); re-run the script phase first`);
    return this.d.artifacts.approve(artifactId);
  }

  rejectArtifact(videoId: string, artifactId: number, notes: string) {
    const v = this.d.videos.get(videoId);
    const a = this.d.artifacts.get(artifactId);
    if (!v || !a || a.video_id !== videoId) throw httpError(404, 'Artifact not found');
    if (a.kind !== 'script') throw new TransitionError(`Rejecting ${a.kind} artifacts is not supported yet`);
    if (a.approved && v.status === 'SCRIPT_APPROVED') this.d.videos.update(videoId, { status: 'SCRIPTED' });
    return this.d.artifacts.reject(artifactId, notes);
  }

  needsAction(): NeedsActionItem[] {
    const candidates = [...VIDEO_STATUSES.filter((s) => gateFor(s)), 'ASSEMBLED' as const];
    return this.d.videos
      .listByStatus(candidates)
      .filter((v) => !this.d.jobs.activeForVideo(v.id))
      .flatMap((v) => {
        const g = this.gate(v.id, v.status);
        if (!g) return [];
        return [{
          video_id: v.id,
          video_title: v.title,
          channel_slug: v.channel_slug,
          channel_name: v.channel_name,
          status: v.status,
          callToAction: v.status === 'WAITING_ASSETS' ? g.callToAction : g.title,
        }];
      });
  }

  /** Accept a render whose QA failed (e.g. intentionally over 60s). */
  acceptQa(videoId: string, note: string) {
    const v = this.d.videos.get(videoId);
    if (!v) throw httpError(404, 'Video not found');
    const qa = this.d.artifacts.latest(videoId, 'qa');
    if (!qa) throw new TransitionError('Run the QA check first');
    this.assertIdle(videoId);
    this.d.videos.update(videoId, { status: applyHumanAction('accept_qa', v.status) });
    this.d.artifacts.reject(qa.id, `Accepted despite QA: ${note}`); // keeps the note on the QA record
    return this.detail(videoId);
  }

  markPublished(videoId: string, urls: Partial<Record<'youtube' | 'instagram' | 'facebook', string>>) {
    const v = this.d.videos.get(videoId);
    if (!v) throw httpError(404, 'Video not found');
    this.assertIdle(videoId);
    this.d.videos.update(videoId, { status: applyHumanAction('mark_published', v.status), published_at: new Date().toISOString(), published_urls: urls });
    return this.detail(videoId);
  }

  /** Queue hooks: keep videos.current_phase in sync with active jobs. */
  onJobEnqueued(job: Job) {
    if (job.video_id) this.d.videos.update(job.video_id, { current_phase: job.phase });
  }
  onJobFinished(job: Job) {
    if (!job.video_id) return;
    const active = this.d.jobs.activeForVideo(job.video_id);
    this.d.videos.update(job.video_id, { current_phase: active?.phase ?? null });
  }

  /** Registered phases, minus assembly for video types whose renderer can't assemble yet. */
  private implementedFor(type: VideoDetail['video_type']): Set<string> {
    const set = new Set(this.d.implementedPhases);
    if (!getRenderer(type).assemble) set.delete('assemble');
    return set;
  }

  private gate(videoId: string, status: VideoDetail['status']) {
    if (status === 'ASSEMBLED') {
      const qa = this.d.artifacts.latest(videoId, 'qa');
      const render = this.d.artifacts.latest(videoId, 'render');
      if (qa && render && qa.meta.renderArtifactId === render.id && qa.meta.verdict === 'fail') {
        return { status, title: 'QA found problems', callToAction: `${qa.meta.fails} check(s) failed. Fix and re-run the failing phase, or accept the render anyway.` };
      }
      return null;
    }
    const g = gateFor(status);
    if (g && status === 'WAITING_ASSETS') g.callToAction = this.d.assetGate?.(videoId) ?? g.callToAction;
    return g;
  }

  private assertIdle(videoId: string) {
    const active = this.d.jobs.activeForVideo(videoId);
    if (active) throw httpError(409, `A ${active.phase} job is already ${active.status} for this video`);
  }
}
