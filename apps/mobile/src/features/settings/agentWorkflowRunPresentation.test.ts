import { ProjectId, type AgentWorkflowRunSummary } from "@lmcstools/core";
import { describe, expect, it } from "vite-plus/test";

import { mergeAgentWorkflowRunSummaries } from "./agentWorkflowRunPresentation";

const run = (
  id: string,
  status: AgentWorkflowRunSummary["status"],
  updatedAt: string,
): AgentWorkflowRunSummary => ({
  id,
  projectId: ProjectId.make("project-1"),
  workflowId: "workflow-1",
  workflowName: "Build and verify",
  status,
  currentStepIndex: null,
  steps: [],
  createdAt: "2026-12-31T00:00:00Z",
  updatedAt,
});

describe("agent workflow run presentation", () => {
  it("keeps a newer live event over a stale query snapshot", () => {
    const live = run("run-1", "running", "2026-12-31T00:02:00Z");
    const stale = run("run-1", "queued", "2026-12-31T00:01:00Z");
    expect(mergeAgentWorkflowRunSummaries([live], [stale])).toEqual([live]);
  });

  it("applies newer updates and sorts runs by update time", () => {
    const first = run("run-1", "running", "2026-12-31T00:02:00Z");
    const second = run("run-2", "queued", "2026-12-31T00:01:00Z");
    const completed = run("run-1", "succeeded", "2026-12-31T00:03:00Z");
    expect(mergeAgentWorkflowRunSummaries([first], [second, completed])).toEqual([
      completed,
      second,
    ]);
  });
});
