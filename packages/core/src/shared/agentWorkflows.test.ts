import { describe, expect, it } from "vite-plus/test";

import type { AgentWorkflow } from "../contracts/settings.ts";
import {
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
