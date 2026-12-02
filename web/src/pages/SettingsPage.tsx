import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { RUNNER_KINDS, type Settings } from '../../../shared/types.ts';
import { api, errorMessage } from '../api.ts';

const runnerHelp: Record<Settings['runner'], string> = {
  cli: 'Spawns `claude -p` headless. Uses your Claude Code login (your plan). Recommended.',
  sdk: 'Agent SDK in-process. Per the SDK docs this authenticates with ANTHROPIC_API_KEY from .env (API billing).',
  mock: 'Fake agent output. Spends nothing — for trying the UI and tests.',
};

export function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: api.settings.get });
  const { data: agents = [] } = useQuery({ queryKey: ['agents'], queryFn: api.agents });
  const [v, setV] = useState<Settings | null>(null);
  useEffect(() => {
    if (data) setV(data);
  }, [data]);
  const save = useMutation({
    mutationFn: api.settings.update,
    onSuccess: (s) => qc.setQueryData(['settings'], s),
  });

  if (!v) return <p className="text-slate-400">Loading…</p>;
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <form
        className="card space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(v);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label">Agent concurrency</label>
            <input
              type="number"
              min={1}
              max={8}
              className="input"
              value={v.agentConcurrency}
              onChange={(e) => setV({ ...v, agentConcurrency: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="label">Model override</label>
            <input
              className="input"
              placeholder="agent default"
              value={v.model}
              onChange={(e) => setV({ ...v, model: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Max turns (0 = no limit)</label>
            <input
              type="number"
              min={0}
              className="input"
              value={v.maxTurns}
              onChange={(e) => setV({ ...v, maxTurns: Number(e.target.value) })}
            />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <label className="label">TTS provider</label>
            <select className="input" value={v.ttsProvider} onChange={(e) => setV({ ...v, ttsProvider: e.target.value as Settings['ttsProvider'] })}>
              <option value="edge">edge-tts (online voices)</option>
              <option value="silent">silent placeholder (offline)</option>
            </select>
          </div>
          <div>
            <label className="label">Speech rate</label>
            <input className="input" value={v.ttsRate} onChange={(e) => setV({ ...v, ttsRate: e.target.value })} placeholder="+0%" />
          </div>
          <div>
            <label className="label">Captions</label>
            <select className="input" value={v.captionProvider} onChange={(e) => setV({ ...v, captionProvider: e.target.value as Settings['captionProvider'] })}>
              <option value="auto">Whisper, else estimate</option>
              <option value="whisper">Whisper only</option>
              <option value="estimate">Estimate from script</option>
            </select>
          </div>
          <div>
            <label className="label">Whisper model</label>
            <select className="input" value={v.whisperModel} onChange={(e) => setV({ ...v, whisperModel: e.target.value })}>
              {['tiny', 'base', 'small', 'medium', 'large-v3'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label">Music level (dB, before ducking)</label>
            <input type="number" min={-40} max={0} className="input" value={v.musicVolumeDb} onChange={(e) => setV({ ...v, musicVolumeDb: Number(e.target.value) })} />
          </div>
          <label className="flex items-center gap-2 pt-5 text-sm sm:col-span-2">
            <input type="checkbox" checked={v.exportBothAspects} onChange={(e) => setV({ ...v, exportBothAspects: e.target.checked })} />
            Also export the other aspect ratio (9:16 ↔ 16:9)
          </label>
        </div>
        <div>
          <label className="label">Agent runner</label>
          <div className="space-y-2">
            {RUNNER_KINDS.map((k) => (
              <label key={k} className="flex items-start gap-2 text-sm">
                <input type="radio" name="runner" checked={v.runner === k} onChange={() => setV({ ...v, runner: k })} />
                <span>
                  <span className="font-mono">{k}</span> — <span className="text-slate-400">{runnerHelp[k]}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        {save.error && <p className="text-sm text-red-400">{errorMessage(save.error)}</p>}
        <button className="btn-primary" disabled={save.isPending}>
          {save.isSuccess && !save.isPending ? 'Saved ✓' : 'Save settings'}
        </button>
        <p className="text-xs text-slate-500">
          API keys and paths live in <code>.env</code> (see <code>.env.example</code>) and are never stored in the
          database.
        </p>
      </form>

      <section className="card">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Agents (.claude/agents)</h2>
        <ul className="space-y-3 text-sm">
          {agents.map((a) => (
            <li key={a.name}>
              <div className="font-mono text-indigo-300">{a.name}</div>
              <div className="text-slate-400">{a.description}</div>
              <div className="text-xs text-slate-500">
                tools: {a.tools.join(', ') || 'none'} · model: {a.model ?? 'default'}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
