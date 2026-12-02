import type {
  ApiError,
  Channel,
  ChannelInput,
  ChannelSummary,
  Job,
  JobEvent,
  Settings,
} from '../../shared/types.ts';

export class HttpError extends Error {
  constructor(public status: number, public body: ApiError) {
    super(body.error);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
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

export const api = {
  channels: {
    list: () => request<ChannelSummary[]>('/api/channels'),
    get: (id: string | number) => request<Channel>(`/api/channels/${id}`),
    create: (input: Partial<ChannelInput>) => post<Channel>('/api/channels', input),
    update: (id: number, patch: Partial<ChannelInput>) =>
      request<Channel>(`/api/channels/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    remove: (id: number) => request<void>(`/api/channels/${id}`, { method: 'DELETE' }),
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
  settings: {
    get: () => request<Settings>('/api/settings'),
    update: (patch: Partial<Settings>) =>
      request<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  },
  agents: () => request<AgentInfo[]>('/api/agents'),
};

export function errorMessage(err: unknown): string {
  if (err instanceof HttpError && Array.isArray(err.body.details)) {
    return err.body.details
      .map((d: { path?: string[]; message: string }) => `${d.path?.join('.') ?? ''}: ${d.message}`)
      .join('; ');
  }
  return err instanceof Error ? err.message : String(err);
}
