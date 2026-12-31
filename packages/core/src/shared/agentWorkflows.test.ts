import { describe, expect, it } from "vite-plus/test";

import type { AgentWorkflow } from "../contracts/settings.ts";
import {
  removeAgentProfileFromSettings,
  resolveDefaultAgentWorkflowId,
  setAgentWorkflowVerificationRetryLimit,
  updateAgentWorkflowStep,
} from "./agentWorkflows.ts";

const workflow: AgentWorkflow = {
  id: "wf",
  name: "Build",
  description: "",
  trigger: "manual",
  enabled: true,
  steps: [
    {
      id: "verify",
      name: "Review",
      agentProfileId: "reviewer",
      task: "Review changes",
      role: "verify",
    },
  ],
};

describe("agent workflow configuration helpers", () => {
  it("resolves a valid workspace default and ignores a deleted workflow", () => {
    const workspaceWorkflow = { ...workflow, workspaceId: "workspace-1" };
    const input = {
      agentWorkspaces: [
        { id: "workspace-1", name: "Team", description: "", defaultWorkflowId: "wf" },
      ],
      agentWorkflows: [workspaceWorkflow],
      defaultAgentWorkflowId: null,
      workspaceId: "workspace-1",
    };
    expect(resolveDefaultAgentWorkflowId(input)).toBe("wf");
    expect(resolveDefaultAgentWorkflowId({ ...input, agentWorkflows: [] })).toBeUndefined();
  });

  it("reassigns workflow steps when removing an agent profile", () => {
    const settings = {
      agentProfiles: [
        { id: "planner", name: "Planner", description: "", instructions: "Plan." },
        { id: "builder", name: "Builder", description: "", instructions: "Build." },
      ],
      agentWorkflows: [
        {
          ...workflow,
          steps: [
            {
              id: "plan",
              name: "Plan",
              agentProfileId: "planner",
              task: "Plan",
              role: "plan" as const,
            },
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
              agentProfileId: "planner",
              task: "Review",
              role: "verify" as const,
            },
          ],
        },
      ],
      defaultAgentWorkflowId: "wf",
    };
    const updated = removeAgentProfileFromSettings(settings, "planner");
    expect(updated.agentProfiles.map((profile) => profile.id)).toEqual(["builder"]);
    expect(updated.agentWorkflows[0]?.steps.map((step) => step.agentProfileId)).toEqual([
      "builder",
      "builder",
      "builder",
    ]);
    expect(updated.defaultAgentWorkflowId).toBeUndefined();
  });

  it("removes workflows and their default when the last profile is removed", () => {
    const updated = removeAgentProfileFromSettings(
      {
        agentProfiles: [
          { id: "reviewer", name: "Reviewer", description: "", instructions: "Review." },
        ],
        agentWorkflows: [workflow],
        defaultAgentWorkflowId: workflow.id,
      },
      "reviewer",
    );
    expect(updated.agentProfiles).toEqual([]);
    expect(updated.agentWorkflows).toEqual([]);
    expect(updated.defaultAgentWorkflowId).toBeNull();
  });

  it("updates a step immutably", () => {
    const updated = updateAgentWorkflowStep(workflow, "verify", {
      agentProfileId: "other",
      role: "execute",
    });
    expect(updated.steps[0]?.agentProfileId).toBe("other");
    expect(workflow.steps[0]?.agentProfileId).toBe("reviewer");
  });

  it("bounds verification retries", () => {
    expect(setAgentWorkflowVerificationRetryLimit(workflow, 9).verificationRetryLimit).toBe(5);
    expect(setAgentWorkflowVerificationRetryLimit(workflow, -2).verificationRetryLimit).toBe(0);
  });
});
