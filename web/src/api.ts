import type {
  ApiError,
  Channel,
  ChannelInput,
  ChannelSummary,
  AssetStatus,
  InboxProblem,
  Job,
  JobEvent,
  NeedsActionItem,
  Settings,
  Video,
  VideoDetail,
  VideoStatus,
} from '../../shared/types.ts';

export class HttpError extends Error {
  constructor(public status: number, public body: ApiError) {
    super(body.error);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers:
      init?.body && !(init.body instanceof FormData) ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) throw new HttpError(res.status, body);
  return body as T;
}

const post = <T>(url: string, body?: unknown) =>
  request<T>(url, { method: 'POST', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

export interface AgentInfo {
  name: string;
  description: string;
  tools: string[];
  model?: string;
}

export interface ScheduleItem {
  id: string;
  title: string;
  status: VideoStatus;
  video_type: string;
  format: string;
  scheduled_at: string | null;
  published_at: string | null;
  channel_id: number;
  channel_name: string;
  channel_slug: string;
  posting_schedule: string;
}

export interface Stats {
  days: number;
  byAgent: { agent: string; jobs: number; succeeded: number; failed: number; avg_ms: number | null; total_ms: number; cost: number }[];
  byChannel: { channel: string; slug: string; jobs: number; total_ms: number; cost: number }[];
  daily: { day: string; jobs: number; failed: number; total_ms: number; cost: number }[];
  videosByStatus: { status: VideoStatus; n: number }[];
  published: { last7: number | null; last30: number | null; avg_hours_to_publish: number | null };
}

export const api = {
  channels: {
    list: () => request<ChannelSummary[]>('/api/channels'),
    get: (id: string | number) => request<Channel>(`/api/channels/${id}`),
    create: (input: Partial<ChannelInput>) => post<Channel>('/api/channels', input),
    update: (id: number, patch: Partial<ChannelInput>) =>
      request<Channel>(`/api/channels/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    remove: (id: number) => request<void>(`/api/channels/${id}`, { method: 'DELETE' }),
    music: (id: string | number) =>
      request<{ dir: string; files: string[]; brand: { dir: string; intro: string | null; outro: string | null } }>(`/api/channels/${id}/music`),
  },
  research: {
    start: (channel: string | number) => post<Job>(`/api/channels/${channel}/research`),
    latest: (channel: string | number) =>
      request<{ latestJob: Job | null; latestSuccess: Job | null }>(`/api/channels/${channel}/research`),
  },
  jobs: {
    list: (params: { channelId?: number; status?: string } = {}) => {
      const entries = Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]);
      const qs = new URLSearchParams(entries);
      return request<Job[]>(`/api/jobs${entries.length ? `?${qs}` : ''}`);
    },
    get: (id: string) => request<Job>(`/api/jobs/${id}`),
    events: (id: string) => request<JobEvent[]>(`/api/jobs/${id}/events`),
    cancel: (id: string) => post<Job>(`/api/jobs/${id}/cancel`),
    retry: (id: string) => post<Job>(`/api/jobs/${id}/retry`),
  },
  videos: {
    list: (channel: string | number) => request<Video[]>(`/api/channels/${channel}/videos`),
    create: (channel: string | number, body: Record<string, unknown>) => post<Video>(`/api/channels/${channel}/videos`, body),
    get: (id: string) => request<VideoDetail>(`/api/videos/${id}`),
    update: (id: string, patch: Partial<Pick<Video, 'title' | 'topic' | 'video_type' | 'format' | 'scheduled_at'>>) =>
      request<VideoDetail>(`/api/videos/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    remove: (id: string) => request<void>(`/api/videos/${id}`, { method: 'DELETE' }),
    runPhase: (id: string, phase: string, notes?: string) => post<Job>(`/api/videos/${id}/phases/${phase}/run`, { notes }),
    review: (id: string) => post<Job>(`/api/videos/${id}/review`),
    approve: (id: string, artifactId: number) => post(`/api/videos/${id}/artifacts/${artifactId}/approve`),
    reject: (id: string, artifactId: number, notes: string) => post(`/api/videos/${id}/artifacts/${artifactId}/reject`, { notes }),
    acceptQa: (id: string, note: string) => post<VideoDetail>(`/api/videos/${id}/accept-qa`, { note }),
    markPublished: (id: string, urls: Record<string, string | undefined>) => post<VideoDetail>(`/api/videos/${id}/published`, urls),
  },
  assets: {
    status: (id: string) => request<AssetStatus>(`/api/videos/${id}/assets`),
    upload: async (id: string, files: File[]) => {
      const form = new FormData();
      files.forEach((f) => form.append('files', f, f.name));
      return request<{ saved: string[]; accepted: { file: string; id: string; warnings: string[] }[]; problems: InboxProblem[]; status: AssetStatus }>(
        `/api/videos/${id}/assets`,
        { method: 'POST', body: form },
      );
    },
    rescan: (id: string) => post<{ status: AssetStatus }>(`/api/videos/${id}/assets/rescan`),
    removeInbox: (id: string, file: string) =>
      request<void>(`/api/videos/${id}/assets/inbox/${encodeURIComponent(file)}`, { method: 'DELETE' }),
    fileUrl: (id: string, file: string, bust?: number) =>
      `/api/videos/${id}/assets/ready/${encodeURIComponent(file)}${bust ? `?v=${bust}` : ''}`,
  },
  artifactContent: <T,>(id: number) => request<T>(`/api/artifacts/${id}/content`),
  needsAction: () => request<NeedsActionItem[]>('/api/needs-action'),
  settings: {
    get: () => request<Settings>('/api/settings'),
    update: (patch: Partial<Settings>) =>
      request<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  },
  agents: () => request<AgentInfo[]>('/api/agents'),
  schedule: () => request<{ scheduled: ScheduleItem[]; unscheduled: ScheduleItem[] }>('/api/schedule'),
  stats: (days = 14) => request<Stats>(`/api/stats?days=${days}`),
};

export function errorMessage(err: unknown): string {
  if (err instanceof HttpError && Array.isArray(err.body.details)) {
    return err.body.details
      .map((d: { path?: string[]; message: string }) => `${d.path?.join('.') ?? ''}: ${d.message}`)
      .join('; ');
  }
  return err instanceof Error ? err.message : String(err);
}
