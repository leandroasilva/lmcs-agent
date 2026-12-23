import type { AgentProfile, AgentWorkflow, AgentWorkflowStep } from "../contracts/settings.ts";

export type AgentWorkflowStepLaunchability =
  | { readonly status: "ready"; readonly agent: AgentProfile }
  | {
      readonly status:
        | "workflow-archived"
        | "workflow-disabled"
        | "step-missing"
        | "task-empty"
        | "agent-unavailable"
        | "agent-archived";
    };

/** Shared manual-launch guard for the web and mobile workflow surfaces. */
export function resolveAgentWorkflowStepLaunchability(input: {
  readonly workflow: AgentWorkflow;
  readonly step: AgentWorkflowStep;
  readonly agentProfiles: ReadonlyArray<AgentProfile>;
}): AgentWorkflowStepLaunchability {
  const { workflow, step, agentProfiles } = input;
  if (workflow.archivedAt) return { status: "workflow-archived" };
  if (workflow.enabled === false) return { status: "workflow-disabled" };
  if (!workflow.steps.some((candidate) => candidate.id === step.id)) {
    return { status: "step-missing" };
  }
  if (!step.task.trim()) return { status: "task-empty" };
  const agent = agentProfiles.find((profile) => profile.id === step.agentProfileId);
  if (!agent) return { status: "agent-unavailable" };
  if (agent.archivedAt) return { status: "agent-archived" };
  return { status: "ready", agent };
}
