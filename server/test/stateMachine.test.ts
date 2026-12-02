import { describe, expect, it } from 'vitest';
import { VIDEO_STATUSES } from '../../shared/types.ts';
import {
  actionsFor,
  applyHumanAction,
  canRunPhase,
  gateFor,
  PHASES,
  statusAfterPhase,
  statusIndex,
} from '../src/pipeline/stateMachine.ts';

describe('pipeline state machine', () => {
  it('phases produce statuses in pipeline order', () => {
    const idx = PHASES.map((p) => statusIndex(p.produces));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    for (const p of PHASES) for (const f of p.from) expect(statusIndex(f)).toBeLessThan(statusIndex(p.produces));
  });

  it('runs script as the next step from IDEA/RESEARCHED only', () => {
    expect(canRunPhase('script', 'IDEA')).toEqual({ ok: true, kind: 'next' });
    expect(canRunPhase('script', 'RESEARCHED')).toEqual({ ok: true, kind: 'next' });
    expect(canRunPhase('asset_prompts', 'RESEARCHED').ok).toBe(false);
    expect(canRunPhase('asset_prompts', 'SCRIPTED').ok).toBe(false); // needs approval first
    expect(canRunPhase('asset_prompts', 'SCRIPT_APPROVED')).toEqual({ ok: true, kind: 'next' });
  });

  it('allows re-running any completed phase and rewinds to its output status', () => {
    expect(canRunPhase('script', 'SCRIPTED')).toEqual({ ok: true, kind: 'rerun' });
    expect(canRunPhase('script', 'ASSETS_READY')).toEqual({ ok: true, kind: 'rerun' });
    expect(statusAfterPhase('script')).toBe('SCRIPTED');
    expect(canRunPhase('script', 'PUBLISHED').ok).toBe(false); // published is final
    expect(canRunPhase('nope', 'IDEA').ok).toBe(false);
  });

  it('enforces human gates', () => {
    expect(applyHumanAction('approve_script', 'SCRIPTED')).toBe('SCRIPT_APPROVED');
    expect(() => applyHumanAction('approve_script', 'RESEARCHED')).toThrow(/needs SCRIPTED/);
    expect(applyHumanAction('assets_complete', 'WAITING_ASSETS')).toBe('ASSETS_READY');
    expect(applyHumanAction('mark_published', 'PUBLISH_READY')).toBe('PUBLISHED');
  });

  it('shows a call to action at every human gate', () => {
    expect(gateFor('SCRIPTED')?.title).toMatch(/Approve/);
    expect(gateFor('WAITING_ASSETS')).not.toBeNull();
    expect(gateFor('PUBLISH_READY')).not.toBeNull();
    expect(gateFor('RESEARCHED')).toBeNull();
  });

  it('lists next and re-run actions, flagging unimplemented phases', () => {
    const a = actionsFor('SCRIPT_APPROVED', new Set(['script']));
    expect(a).toEqual([
      { phase: 'script', label: 'Write script', kind: 'rerun', available: true },
      { phase: 'asset_prompts', label: 'Write asset prompts', kind: 'next', available: false },
    ]);
    expect(actionsFor('PUBLISHED', new Set())).toEqual([]);
  });

  it('every status is reachable', () => {
    const reachable = new Set<string>(['IDEA', 'RESEARCHED']);
    PHASES.forEach((p) => reachable.add(p.produces));
    ['SCRIPT_APPROVED', 'WAITING_ASSETS', 'ASSETS_READY', 'PUBLISHED'].forEach((s) => reachable.add(s));
    expect([...reachable].sort()).toEqual([...VIDEO_STATUSES].sort());
  });
});
