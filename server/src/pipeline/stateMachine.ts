import { VIDEO_STATUSES, type HumanGate, type PhaseAction, type VideoStatus } from '../../../shared/types.ts';

/**
 * Video pipeline:
 * IDEA -> RESEARCHED -> SCRIPTED -> SCRIPT_APPROVED(human) -> ASSET_PROMPTS_READY
 * -> WAITING_ASSETS(human) -> ASSETS_READY -> VOICED -> ASSEMBLED -> QA_PASSED
 * -> PUBLISH_READY(human) -> PUBLISHED
 *
 * Agent phases move a video forward on success. Human actions move it through gates.
 * Any completed phase can be re-run: it creates a new artifact version and rewinds the
 * video to that phase's output status (downstream work must be redone/re-approved).
 */

export interface PhaseDef {
  id: string;
  label: string;
  agent: string;
  /** Statuses from which this phase runs as the *next* step. */
  from: VideoStatus[];
  /** Status the video gets when the phase succeeds. */
  produces: VideoStatus;
}

export const PHASES: PhaseDef[] = [
  { id: 'script', label: 'Write script', agent: 'script-writer', from: ['IDEA', 'RESEARCHED'], produces: 'SCRIPTED' },
  { id: 'asset_prompts', label: 'Write asset prompts', agent: 'asset-prompt-writer', from: ['SCRIPT_APPROVED'], produces: 'ASSET_PROMPTS_READY' },
  { id: 'voice', label: 'Generate voiceover', agent: 'tts', from: ['ASSETS_READY'], produces: 'VOICED' },
  { id: 'assemble', label: 'Assemble video', agent: 'remotion-composer', from: ['VOICED'], produces: 'ASSEMBLED' },
  { id: 'qa', label: 'QA check', agent: 'qa-checker', from: ['ASSEMBLED'], produces: 'QA_PASSED' },
  { id: 'publish', label: 'Write metadata & publish folder', agent: 'metadata-writer', from: ['QA_PASSED'], produces: 'PUBLISH_READY' },
];

export const HUMAN_ACTIONS = {
  approve_script: { from: 'SCRIPTED', to: 'SCRIPT_APPROVED' },
  request_assets: { from: 'ASSET_PROMPTS_READY', to: 'WAITING_ASSETS' },
  assets_complete: { from: 'WAITING_ASSETS', to: 'ASSETS_READY' },
  accept_qa: { from: 'ASSEMBLED', to: 'QA_PASSED' }, // accept a render despite QA failures
  mark_published: { from: 'PUBLISH_READY', to: 'PUBLISHED' },
} as const satisfies Record<string, { from: VideoStatus; to: VideoStatus }>;
export type HumanAction = keyof typeof HUMAN_ACTIONS;

const GATES: Partial<Record<VideoStatus, Omit<HumanGate, 'status'>>> = {
  // ASSEMBLED isn't a gate by itself; the service adds one when the latest QA run failed.
  SCRIPTED: { title: 'Approve the script', callToAction: 'Review the script and originality check, then approve it or request a revision.' },
  WAITING_ASSETS: { title: 'Drop your assets', callToAction: 'Generate the Veo/Flow assets from the prompts and drop them into the asset inbox.' },
  PUBLISH_READY: { title: 'Upload & publish', callToAction: 'Upload the files in the publish folder, then mark the video as published.' },
};

export const statusIndex = (s: VideoStatus) => VIDEO_STATUSES.indexOf(s);
export const getPhase = (id: string) => PHASES.find((p) => p.id === id);

export class TransitionError extends Error {
  statusCode = 409;
}

/** Is `phase` runnable from `status` — as the next step, or as a re-run of a completed phase? */
export function canRunPhase(phaseId: string, status: VideoStatus): { ok: boolean; kind?: 'next' | 'rerun' } {
  const p = getPhase(phaseId);
  if (!p) return { ok: false };
  if (p.from.includes(status)) return { ok: true, kind: 'next' };
  if (status !== 'PUBLISHED' && statusIndex(status) >= statusIndex(p.produces)) return { ok: true, kind: 'rerun' };
  return { ok: false };
}

/** Status after a phase succeeds (forward for next-step runs, rewind for re-runs). */
export function statusAfterPhase(phaseId: string): VideoStatus {
  const p = getPhase(phaseId);
  if (!p) throw new TransitionError(`Unknown phase: ${phaseId}`);
  return p.produces;
}

export function applyHumanAction(action: HumanAction, status: VideoStatus): VideoStatus {
  const t = HUMAN_ACTIONS[action];
  if (!t) throw new TransitionError(`Unknown action: ${action}`);
  if (t.from !== status) throw new TransitionError(`Cannot ${action.replace('_', ' ')} from ${status} (needs ${t.from})`);
  return t.to;
}

export function gateFor(status: VideoStatus): HumanGate | null {
  const g = GATES[status];
  return g ? { status, ...g } : null;
}

/** Buttons the dashboard shows. `implemented` = phases that have a handler registered. */
export function actionsFor(status: VideoStatus, implemented: Set<string>): PhaseAction[] {
  const out: PhaseAction[] = [];
  for (const p of PHASES) {
    const r = canRunPhase(p.id, status);
    if (r.ok) out.push({ phase: p.id, label: p.label, kind: r.kind!, available: implemented.has(p.id) });
  }
  return out;
}
