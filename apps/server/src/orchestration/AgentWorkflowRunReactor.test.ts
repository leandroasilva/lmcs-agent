import { describe, expect, it } from "vite-plus/test";

import { buildAgentWorkflowStepPrompt } from "./AgentWorkflowRunReactor.ts";

describe("agent workflow step prompts", () => {
  it("includes the original chat request in the agent's step prompt", () => {
    expect(
      buildAgentWorkflowStepPrompt({
        task: "Create an implementation plan.",
        role: "plan",
        request: "Add multi-agent workflows with separate models.",
      }),
    ).toBe(
      "Create an implementation plan.\n\nUser request:\nAdd multi-agent workflows with separate models.",
    );
  });

  it("sends execution output and the verifier's requested changes back to the executor", () => {
    expect(
      buildAgentWorkflowStepPrompt({
        task: "Implement the requested feature.",
        role: "execute",
        previousOutput: "The plan recommends adding coverage.",
        priorFeedback: "Add a regression test for offline retries.",
      }),
    ).toBe(
      "Implement the requested feature.\n\nResult from the previous step:\nThe plan recommends adding coverage.\n\nVerifier feedback:\nAdd a regression test for offline retries.",
    );
  });

  it("asks the verifier for a structured decision and includes the execution result", () => {
    const prompt = buildAgentWorkflowStepPrompt({
      task: "Review the implementation.",
      role: "verify",
      executionOutput: "Added retry handling and a focused test.",
    });

    expect(prompt).toContain(
      'Return exactly one JSON object: {"decision":"approved"} or {"decision":"changes-requested","feedback":"..."}.',
    );
    expect(prompt).toContain("Execution result:\nAdded retry handling and a focused test.");
  });
});
