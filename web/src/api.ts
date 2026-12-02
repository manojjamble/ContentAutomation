import type { ApiError, Channel, ChannelInput, ChannelSummary } from '../../shared/types.ts';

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

export const api = {
  channels: {
    list: () => request<ChannelSummary[]>('/api/channels'),
    get: (id: string | number) => request<Channel>(`/api/channels/${id}`),
    create: (input: Partial<ChannelInput>) =>
      request<Channel>('/api/channels', { method: 'POST', body: JSON.stringify(input) }),
    update: (id: number, patch: Partial<ChannelInput>) =>
      request<Channel>(`/api/channels/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    remove: (id: number) => request<void>(`/api/channels/${id}`, { method: 'DELETE' }),
  },
};

export function errorMessage(err: unknown): string {
  if (err instanceof HttpError && Array.isArray(err.body.details)) {
    return err.body.details
      .map((d: { path?: string[]; message: string }) => `${d.path?.join('.') ?? ''}: ${d.message}`)
      .join('; ');
  }
  return err instanceof Error ? err.message : String(err);
}
