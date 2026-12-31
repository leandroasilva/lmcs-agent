import type { AgentWorkflowRunSummary } from "@lmcstools/core";

/** Merge a replayed run snapshot with live events without rolling back newer state. */
export function mergeAgentWorkflowRunSummaries(
  current: ReadonlyArray<AgentWorkflowRunSummary>,
  updates: ReadonlyArray<AgentWorkflowRunSummary>,
): ReadonlyArray<AgentWorkflowRunSummary> {
  const byId = new Map(current.map((run) => [run.id, run]));
  for (const run of updates) {
    const existing = byId.get(run.id);
    if (!existing || existing.updatedAt <= run.updatedAt) byId.set(run.id, run);
  }
  return [...byId.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
