// Feature flags of the canvas copilot's conversation features (README "Context strategy"). Each one defaults ON
// (they passed the no-regression gate in runs/live/REPORT.md §4) and can be switched off with an env var = 0.
export type CopilotFeatures = {
  /** render the client's change journal ("changes since your last turn") at the top of the snapshot */
  journal: boolean;
  /** approved tool calls re-check their target ids against the current canvas + journal (stale approval = no-op) */
  staleApprovals: boolean;
  /** drop reasoning + tool-call/result pairs from turns older than `keepTurns` */
  prune: boolean;
  /** rolling conversation memory (summary of covered turns, fast model) when history exceeds `historyBudget` */
  memory: boolean;
  /** user turns before the current one kept verbatim (with their tool calls) */
  keepTurns: number;
  /** estimated history tokens (calibrated with measured usage) above which older turns are summarised */
  historyBudget: number;
};

type Env = Record<string, string | undefined>;
// browser-safe: model.ts (snapshot) imports this file, and the browser bundle has no `process`
const penv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};
const on = (v: string | undefined) => v === undefined || v === '' || !/^(0|false|off|no)$/i.test(v);
const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return v && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

export function copilotFeatures(env: Env = penv()): CopilotFeatures {
  return {
    journal: on(env.DIAGRAM_COPILOT_JOURNAL),
    staleApprovals: on(env.DIAGRAM_COPILOT_STALE_APPROVALS),
    prune: on(env.DIAGRAM_COPILOT_PRUNE),
    memory: on(env.DIAGRAM_COPILOT_MEMORY),
    keepTurns: num(env.DIAGRAM_COPILOT_KEEP_TURNS, 3, 1, 20),
    historyBudget: num(env.DIAGRAM_COPILOT_HISTORY_BUDGET, 3000, 300, 200_000),
  };
}

/** Round 9 editing concepts (knowledge/35-agentic-editing.md, ADR 0003). DIAGRAM_COPILOT_X = comma list; unset =
 *  DEFAULT_X (the winning set: 81 % -> 100 % on the hard edit bench, cheaper); "none" = the pre-round-9 copilot;
 *  "default" inside a list expands to DEFAULT_X (e.g. "default,plan").
 *  tools2  set_flow, edit_panel_row, update_nodes.redundant       consist  newIssues after each write
 *  turnlog "already done in this turn" on top of the snapshot      seq      one write per step for dependent edits + nowOnCanvas echo
 *  experimental, off: plan (checklist + verify), snap2 (panels/mirror/mgmt in snapshot), lean (fewer tools),
 *  irops (raw IR + one batch edit tool) */
export const DEFAULT_X = ['tools2', 'consist', 'turnlog', 'seq'];
export function xflags(env: Env = penv()): string[] {
  const v = env.DIAGRAM_COPILOT_X; if (v === undefined) return DEFAULT_X;
  return v.split(',').map(x => x.trim()).filter(x => x && x !== 'none').flatMap(x => (x === 'default' ? DEFAULT_X : [x]));
}
export const xon = (k: string, env: Env = penv()) => xflags(env).includes(k);
