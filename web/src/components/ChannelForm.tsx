import { useState, type FormEvent } from 'react';
import { PLATFORMS, VIDEO_TYPES, type ChannelInput } from '../../../shared/types.ts';

export const emptyChannel: ChannelInput = {
  slug: '',
  name: '',
  niche: '',
  language: 'en',
  platforms: ['youtube'],
  brand_voice: '',
  visual_style: '',
  default_video_type: 'image-voice',
  posting_schedule: '',
  tts_voice: '',
};

interface Props {
  initial: ChannelInput;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (value: ChannelInput) => void;
}

export function ChannelForm({ initial, submitLabel, busy, error, onSubmit }: Props) {
  const [v, setV] = useState<ChannelInput>(initial);
  const set = <K extends keyof ChannelInput>(k: K, val: ChannelInput[K]) => setV((p) => ({ ...p, [k]: val }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(v);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label className="label">Name</label>
          <input className="input" value={v.name} onChange={(e) => set('name', e.target.value)} required />
        </div>
        <div>
          <label className="label">Slug</label>
          <input
            className="input font-mono"
            value={v.slug}
            onChange={(e) => set('slug', e.target.value.toLowerCase())}
            placeholder="my-channel"
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Language</label>
            <input className="input" value={v.language} onChange={(e) => set('language', e.target.value)} />
          </div>
          <div>
            <label className="label">TTS voice</label>
            <input
              className="input font-mono"
              placeholder="auto"
              title="edge-tts voice, e.g. en-US-AndrewNeural (list: edge-tts --list-voices)"
              value={v.tts_voice}
              onChange={(e) => set('tts_voice', e.target.value.trim())}
            />
          </div>
        </div>
      </div>

      <div>
        <label className="label">Niche</label>
        <input className="input" value={v.niche} onChange={(e) => set('niche', e.target.value)} />
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label className="label">Platforms</label>
          <div className="flex gap-3 pt-1">
            {PLATFORMS.map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-sm capitalize">
                <input
                  type="checkbox"
                  checked={v.platforms.includes(p)}
                  onChange={(e) =>
                    set('platforms', e.target.checked ? [...v.platforms, p] : v.platforms.filter((x) => x !== p))
                  }
                />
                {p}
              </label>
            ))}
          </div>
        </div>
        <div>
          <label className="label">Default video type</label>
          <select
            className="input"
            value={v.default_video_type}
            onChange={(e) => set('default_video_type', e.target.value as ChannelInput['default_video_type'])}
          >
            {VIDEO_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Posting schedule</label>
          <input
            className="input"
            value={v.posting_schedule}
            onChange={(e) => set('posting_schedule', e.target.value)}
            placeholder="Mon/Wed/Fri 18:00"
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label">Brand voice (markdown)</label>
          <textarea
            className="input h-48 font-mono"
            value={v.brand_voice}
            onChange={(e) => set('brand_voice', e.target.value)}
          />
        </div>
        <div>
          <label className="label">Visual style (markdown)</label>
          <textarea
            className="input h-48 font-mono"
            value={v.visual_style}
            onChange={(e) => set('visual_style', e.target.value)}
          />
        </div>
      </div>

      {error && <p className="rounded-md border border-red-900 bg-red-950/50 p-2 text-sm text-red-300">{error}</p>}
      <button className="btn-primary" disabled={busy}>
        {busy ? 'Saving…' : submitLabel}
      </button>
    </form>
  );
}
