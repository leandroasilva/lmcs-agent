import { describe, expect, it } from "vite-plus/test";

import { ProjectId, ThreadId } from "./baseSchemas.ts";
import { applyAgentWorkflowRunEvent, type AgentWorkflowRun } from "./agentWorkflowRuns.ts";

const run = (): AgentWorkflowRun => ({
  id: "run-1",
  projectId: ProjectId.make("project-1"),
  workflowId: "workflow-1",
  workflowName: "Build and verify",
  retryLimit: 1,
  status: "running",
  currentStepIndex: 2,
  createdAt: "2026-12-31T00:00:00Z",
  updatedAt: "2026-12-31T00:00:00Z",
  steps: [
    {
      id: "plan",
      name: "Plan",
      role: "plan",
      agentProfileId: "planner",
      task: "Plan",
      agentInstructions: "Plan",
      status: "succeeded",
    },
    {
      id: "execute",
      name: "Execute",
      role: "execute",
      agentProfileId: "builder",
      task: "Build",
      agentInstructions: "Build",
      status: "succeeded",
      output: "Changed files",
      threadId: ThreadId.make("exec-thread"),
    },
    {
      id: "verify",
      name: "Verify",
      role: "verify",
      agentProfileId: "reviewer",
      task: "Review",
      agentInstructions: "Review",
      status: "running",
      threadId: ThreadId.make("verify-thread"),
    },
  ],
});

describe("agent workflow verification", () => {
  it("rejects a verifier completion without an explicit decision", () => {
    expect(
      applyAgentWorkflowRunEvent(run(), {
        type: "step.succeeded",
        stepId: "verify",
        output: "Looks good",
        at: "2026-12-31T00:01:00Z",
      }),
    ).toEqual({ ok: false, reason: "invalid-transition" });
  });

  it("completes the workflow when verification is approved", () => {
    const result = applyAgentWorkflowRunEvent(run(), {
      type: "step.succeeded",
      stepId: "verify",
      verification: "approved",
      output: "Approved",
      at: "2026-12-31T00:01:00Z",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.run.status).toBe("succeeded");
  });

  it("returns to execution with verifier feedback when changes are requested", () => {
    const result = applyAgentWorkflowRunEvent(run(), {
      type: "step.succeeded",
      stepId: "verify",
      verification: "changes-requested",
      output: "Add a missing test",
      at: "2026-12-31T00:01:00Z",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.run.currentStepIndex).toBe(1);
      expect(result.run.verificationRetries).toBe(1);
      expect(result.run.steps[2]?.verification).toBe("changes-requested");
      expect(result.run.steps[1]?.status).toBe("pending");
      expect(result.run.steps[1]?.threadId).toBeUndefined();
    }
  });

  it("fails after the configured retry limit", () => {
    const result = applyAgentWorkflowRunEvent(
      { ...run(), verificationRetries: 1 },
      {
        type: "step.succeeded",
        stepId: "verify",
        verification: "changes-requested",
        output: "Still failing",
        at: "2026-12-31T00:01:00Z",
      },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.run.status).toBe("failed");
  });
});
