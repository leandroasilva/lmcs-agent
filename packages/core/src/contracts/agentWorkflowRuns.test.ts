import { describe, expect, it } from "vite-plus/test";

import { ProjectId, ThreadId } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import {
  applyAgentWorkflowRunEvent,
  parseAgentWorkflowVerification,
  prepareAgentWorkflowRun,
  resumeAgentWorkflowRun,
  retryAgentWorkflowRun,
  summarizeAgentWorkflowRun,
  type AgentWorkflowRun,
} from "./agentWorkflowRuns.ts";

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
  it("includes verifier feedback in the public run summary", () => {
    const source: AgentWorkflowRun = {
      ...run(),
      steps: run().steps.map((step) =>
        step.id === "verify"
          ? { ...step, verification: "changes-requested", output: "Add a regression test" }
          : step,
      ),
    };
    const summary = summarizeAgentWorkflowRun(source);
    expect(summary.steps[2]?.verification).toBe("changes-requested");
    expect(summary.steps[2]?.output).toBe("Add a regression test");
  });

  it("rejects role-based workflows with duplicate executors", () => {
    const workflow = {
      id: "workflow-1",
      name: "Team",
      description: "",
      trigger: "manual" as const,
      enabled: true,
      steps: [
        {
          id: "execute-1",
          name: "Execute 1",
          agentProfileId: "agent",
          task: "Do",
          role: "execute" as const,
        },
        {
          id: "execute-2",
          name: "Execute 2",
          agentProfileId: "agent",
          task: "Also do",
          role: "execute" as const,
        },
        {
          id: "verify",
          name: "Verify",
          agentProfileId: "agent",
          task: "Check",
          role: "verify" as const,
        },
      ],
    };
    expect(
      prepareAgentWorkflowRun({
        id: "run",
        projectId: ProjectId.make("project"),
        workflow,
        agentProfiles: [
          { id: "agent", name: "Agent", description: "", instructions: "Do the task." },
        ],
        createdAt: "2026-12-31T00:00:00Z",
      }),
    ).toEqual({ ok: false, reason: "ambiguous-role" });
  });

  it("snapshots a distinct model selection for each workflow role", () => {
    const workflow = {
      id: "workflow-1",
      name: "Plan and build",
      description: "",
      trigger: "manual" as const,
      enabled: true,
      steps: [
        {
          id: "execute",
          name: "Execute",
          agentProfileId: "builder",
          task: "Build",
          role: "execute" as const,
        },
        {
          id: "verify",
          name: "Verify",
          agentProfileId: "reviewer",
          task: "Review",
          role: "verify" as const,
        },
      ],
    };
    const prepared = prepareAgentWorkflowRun({
      id: "run-1",
      projectId: ProjectId.make("project-1"),
      workflow,
      agentProfiles: [
        {
          id: "builder",
          name: "Builder",
          description: "",
          instructions: "Implement changes.",
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex-work"),
            model: "gpt-6-luna",
            options: [{ id: "effort", value: "high" }],
          },
        },
        {
          id: "reviewer",
          name: "Reviewer",
          description: "",
          instructions: "Review carefully.",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claude-work"),
            model: "claude-sonnet-review",
          },
        },
      ],
      createdAt: "2026-12-31T00:00:00Z",
    });
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.run.steps[0]?.modelSelection).toEqual({
        instanceId: ProviderInstanceId.make("codex-work"),
        model: "gpt-6-luna",
        options: [{ id: "effort", value: "high" }],
      });
      expect(prepared.run.steps[1]?.modelSelection).toEqual({
        instanceId: ProviderInstanceId.make("claude-work"),
        model: "claude-sonnet-review",
      });
    }
  });

  it("preserves the original request in the run and its retries", () => {
    const workflow = {
      id: "workflow-1",
      name: "Plan and build",
      description: "",
      trigger: "manual" as const,
      enabled: true,
      steps: [
        {
          id: "execute",
          name: "Execute",
          agentProfileId: "builder",
          task: "Build the requested change.",
          role: "execute" as const,
        },
        {
          id: "verify",
          name: "Verify",
          agentProfileId: "reviewer",
          task: "Check the implementation.",
          role: "verify" as const,
        },
      ],
    };
    const prepared = prepareAgentWorkflowRun({
      id: "run-1",
      projectId: ProjectId.make("project-1"),
      workflow,
      agentProfiles: [
        { id: "builder", name: "Builder", description: "", instructions: "Implement." },
        { id: "reviewer", name: "Reviewer", description: "", instructions: "Verify." },
      ],
      request: "Add multi-agent workflows with separate models.",
      createdAt: "2026-12-31T00:00:00Z",
    });
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.run.request).toBe("Add multi-agent workflows with separate models.");
      expect(
        retryAgentWorkflowRun(prepared.run, {
          id: "retry-1",
          createdAt: "2026-12-31T00:01:00Z",
        }).request,
      ).toBe(prepared.run.request);
      expect(
        resumeAgentWorkflowRun(
          { ...prepared.run, status: "failed" },
          { id: "resume-1", createdAt: "2026-12-31T00:01:00Z" },
        )?.request,
      ).toBe(prepared.run.request);
    }
  });

  it("accepts only a complete structured verifier decision", () => {
    expect(parseAgentWorkflowVerification('{"decision":"approved"}')).toEqual({
      decision: "approved",
    });
    expect(
      parseAgentWorkflowVerification('{"decision":"changes-requested","feedback":"Add a test"}'),
    ).toEqual({ decision: "changes-requested", feedback: "Add a test" });
    expect(parseAgentWorkflowVerification('The result is {"decision":"approved"}')).toBeUndefined();
    expect(
      parseAgentWorkflowVerification('{"decision":"changes-requested","feedback":" "}'),
    ).toBeUndefined();
  });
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
