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
const on = (v: string | undefined) => v === undefined || v === '' || !/^(0|false|off|no)$/i.test(v);
const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return v && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

export function copilotFeatures(env: Env = process.env): CopilotFeatures {
  return {
    journal: on(env.DIAGRAM_COPILOT_JOURNAL),
    staleApprovals: on(env.DIAGRAM_COPILOT_STALE_APPROVALS),
    prune: on(env.DIAGRAM_COPILOT_PRUNE),
    memory: on(env.DIAGRAM_COPILOT_MEMORY),
    keepTurns: num(env.DIAGRAM_COPILOT_KEEP_TURNS, 3, 1, 20),
    historyBudget: num(env.DIAGRAM_COPILOT_HISTORY_BUDGET, 3000, 300, 200_000),
  };
}
